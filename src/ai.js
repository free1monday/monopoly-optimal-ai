import {
  PROPERTY_BY_ID, GROUP_PROPERTIES, GROUP_WEIGHTS, CARDS_BY_DECK, money,
} from './data.js';
import { MAX_TRADE_OFFERS_PER_TURN } from './engine.js';

/**
 * A compact Markov model of token movement. The ordinary dice chain is
 * augmented with Go To Jail and jail-release transitions so the stationary
 * distribution contains useful information about the jail corner.
 */
export class MarkovModel {
  constructor() {
    this.size = 40;
    this.transition = this.makeTransitionMatrix();
    this.stationary = this.computeStationary();
  }

  makeTransitionMatrix() {
    const matrix = Array.from({ length: 40 }, () => Array(40).fill(0));
    // Each entry is [sum, probability, isDoubles]. Keeping doubles separate is
    // important for the jail state; summing probabilities alone loses it.
    const outcomes = [];
    for (let a = 1; a <= 6; a += 1) {
      for (let b = 1; b <= 6; b += 1) outcomes.push({ sum: a + b, probability: 1 / 36, doubles: a === b });
    }
    for (let from = 0; from < 40; from += 1) {
      for (const outcome of outcomes) {
        let to;
        if (from === 10) {
          // A failed jail roll leaves the token in jail. A double releases it
          // and moves by the thrown total.
          to = outcome.doubles ? (from + outcome.sum) % 40 : 10;
        } else {
          to = (from + outcome.sum) % 40;
        }
        if (to === 30) to = 10;
        matrix[from][to] += outcome.probability;
      }
    }
    return matrix;
  }

  computeStationary() {
    let distribution = Array(40).fill(1 / 40);
    for (let iteration = 0; iteration < 500; iteration += 1) {
      const next = Array(40).fill(0);
      for (let from = 0; from < 40; from += 1) {
        for (let to = 0; to < 40; to += 1) {
          next[to] += distribution[from] * this.transition[from][to];
        }
      }
      const error = next.reduce((sum, value, index) => sum + Math.abs(value - distribution[index]), 0);
      distribution = next;
      if (error < 1e-12) break;
    }
    const total = distribution.reduce((sum, value) => sum + value, 0);
    return distribution.map((value) => value / total);
  }

  probability(index) { return this.stationary[index] || 0; }
  relativeProbability(index) { return this.probability(index) * 40; }
  groupProbability(group) {
    return (GROUP_PROPERTIES[group] || []).reduce((sum, id) => sum + this.probability(id), 0);
  }
}

/**
 * Decision layer for bots and the human hint button.
 * It uses transparent expected-value heuristics; it does not pretend that a
 * finite heuristic is a proof of global optimality for the whole game.
 */
export class OptimalAI {
  constructor(game) {
    this.game = game;
    this.markov = new MarkovModel();
    this.lastHotelBlockTurn = -1;
    this.tradeChecks = {};
  }

  get state() { return this.game.state; }

  logDecision(playerId, text) {
    const player = this.game.player(playerId);
    this.game.log(`AI ${player.name}: ${text}`, 'ai');
  }

  cashReserve(playerId) {
    const player = this.game.player(playerId);
    const lateGame = this.state.properties.filter((property) => property.owner !== null).length > 18;
    return (lateGame ? 220 : 180) + (player.balance < 500 ? 40 : 0);
  }

  expectedRent(playerId, propertyId) {
    const cell = PROPERTY_BY_ID[propertyId];
    if (!cell) return 0;
    const rent = this.game.calculateRent(propertyId, playerId, { diceTotal: 7 });
    return rent * this.markov.probability(propertyId);
  }

  propertyValue(playerId, propertyId) {
    const cell = PROPERTY_BY_ID[propertyId];
    const property = this.game.propertyState(propertyId);
    if (!cell || !property) return 0;
    const weight = GROUP_WEIGHTS[cell.group] || 1;
    const landing = this.markov.relativeProbability(propertyId);
    const monopoly = cell.type === 'property' && this.game.ownsMonopoly(playerId, cell.group);
    const level = this.game.buildingLevel(property);
    let value = weight * 10 + landing * 8 + this.expectedRent(playerId, propertyId) * 0.7;
    if (monopoly) value += weight * 12;
    value += level * weight * 1.5;
    if (property.mortgaged) value *= 0.65;
    return value;
  }

  /** Score a hypothetical portfolio without mutating the game state. */
  scorePortfolio(playerId, ownedIds, cash, cardCount = 0) {
    const owned = new Set(ownedIds);
    // Cash and deeds must be on comparable scales. A very small cash weight
    // makes every rational bot reject fair trades and hoard money forever.
    let score = cash * 0.5 + cardCount * 30;
    for (const id of owned) {
      const cell = PROPERTY_BY_ID[id];
      const property = this.game.propertyState(id);
      if (!cell || !property) continue;
      const weight = GROUP_WEIGHTS[cell.group] || 1;
      const groupIds = GROUP_PROPERTIES[cell.group] || [];
      const monopoly = cell.type === 'property' && groupIds.length > 0 && groupIds.every((groupId) => owned.has(groupId));
      let rent = 0;
      if (cell.type === 'railroad') {
        const count = [...owned].filter((ownedId) => PROPERTY_BY_ID[ownedId]?.type === 'railroad').length;
        rent = 25 * (2 ** Math.max(0, count - 1));
      } else if (cell.type === 'utility') {
        const count = [...owned].filter((ownedId) => PROPERTY_BY_ID[ownedId]?.type === 'utility').length;
        rent = 7 * (count === 2 ? 10 : 4);
      } else {
        const level = property.owner === playerId ? this.game.buildingLevel(property) : 0;
        rent = !monopoly ? cell.rents[0] : level === 0 ? cell.rents[0] * 2 : cell.rents[level];
      }
      score += cell.price * 0.055 + weight * 3.5 + rent * this.markov.probability(id) * 1.8;
      if (monopoly) score += weight * 16;
      if (property.owner === playerId && !property.mortgaged) score += this.game.buildingLevel(property) * weight * 1.2;
      if (property.mortgaged && property.owner === playerId) score -= weight * 2;
    }
    return score;
  }

  decidePurchase(playerId) {
    const pending = this.state.pending;
    if (!pending || pending.type !== 'purchase') return { buy: false, reason: 'Покупка недоступна' };
    const player = this.game.player(playerId);
    const cell = PROPERTY_BY_ID[pending.propertyId];
    const after = player.balance - cell.price;
    const reserve = this.cashReserve(playerId);
    const value = this.propertyValue(playerId, pending.propertyId);
    let buy;
    let reason;
    if (cell.type === 'utility') {
      // Utilities are deliberately conservative: face-value purchases only
      // with a large liquidity cushion; auction bidding is cheaper.
      buy = after >= Math.max(300, reserve + 100);
      reason = buy
        ? `коммунальная клетка куплена по номиналу: после покупки останется ${money(after)}`
        : `коммунальные клетки имеют вес ${GROUP_WEIGHTS.utility}; сохраняем ликвидность`;
    } else {
      buy = after >= reserve || (value > 150 && after >= 100);
      reason = buy
        ? `вес группы ${GROUP_WEIGHTS[cell.group]} и ожидаемая рента оправдывают покупку; резерв ${money(after)}`
        : `после покупки останется ${money(after)}, ниже резерв ${money(reserve)}`;
    }
    this.logDecision(playerId, `${buy ? 'покупаю' : 'отказываюсь'} от «${cell.name}»: ${reason}.`);
    return { buy, reason };
  }

  auctionMaximum(playerId, propertyId) {
    const player = this.game.player(playerId);
    const cell = PROPERTY_BY_ID[propertyId];
    const factors = {
      orange: 1.25, red: 1.20, railroad: 1.20, lightblue: 1.15,
      pink: 1.10, yellow: 1.0, green: 0.85, darkblue: 0.75,
      brown: 0.70, utility: 0.75,
    };
    let factor = factors[cell.group] || 0.8;
    const owned = this.game.ownedProperties(playerId).map((property) => property.id);
    const groupIds = GROUP_PROPERTIES[cell.group] || [];
    if (cell.type === 'property' && groupIds.every((id) => id === propertyId || owned.includes(id))) factor += 0.10;
    const reserve = this.cashReserve(playerId);
    const affordable = Math.max(0, player.balance - reserve);
    return Math.max(1, Math.min(Math.floor(cell.price * factor), affordable));
  }

  auctionDecision(playerId) {
    const auction = this.state.auction;
    if (!auction) return { pass: true, reason: 'Аукцион завершен' };
    const minimum = this.game.auctionMinimumBid();
    const maximum = this.auctionMaximum(playerId, auction.propertyId);
    const player = this.game.player(playerId);
    if (minimum > maximum || minimum > player.balance) {
      const reason = `минимальная ставка ${money(minimum)} выше лимита ${money(maximum)} или резерва`;
      this.logDecision(playerId, `пропускаю аукцион «${PROPERTY_BY_ID[auction.propertyId].name}»: ${reason}.`);
      return { pass: true, reason };
    }
    const reason = `ставка ${money(minimum)} не превышает математический лимит ${money(maximum)} для группы ${GROUP_WEIGHTS[PROPERTY_BY_ID[auction.propertyId].group]}`;
    this.logDecision(playerId, `ставлю на «${PROPERTY_BY_ID[auction.propertyId].name}»: ${reason}.`);
    return { bid: minimum, reason };
  }

  chooseJailAction(playerId) {
    const player = this.game.player(playerId);
    const freeCount = this.state.properties.filter((property) => property.owner === null).length;
    const earlyGame = freeCount / this.state.properties.length > 0.25;
    const opponentsDeveloped = this.state.players.some((opponent) => {
      if (opponent.id === playerId || !opponent.active) return false;
      return this.game.ownedProperties(opponent.id).some((property) => {
        const cell = PROPERTY_BY_ID[property.id];
        return cell.type === 'property' && this.game.ownsMonopoly(opponent.id, cell.group) && this.game.buildingLevel(property) > 0;
      });
    });
    // Home rule: pass the turn or pay the 50 000 ₽ fine; after three passes the
    // player leaves jail for free, so staying is cheap but loses tempo.
    const attemptsLeft = 3 - player.jailTurns;
    let action;
    let reason;
    if (player.balance < 50) {
      action = 'pass';
      reason = 'на залог не хватает наличных, пропускаем ход';
    } else if (player.jailCards.length) {
      action = 'card';
      reason = 'есть карточка освобождения — выходим бесплатно';
    } else if (earlyGame && !opponentsDeveloped) {
      action = 'pay';
      reason = 'ранняя фаза: платим штраф 50 000 ₽ и быстрее возвращаемся к скупке свободных клеток';
    } else if (attemptsLeft > 1) {
      action = 'pass';
      reason = `поздняя фаза: пропускаем ход вместо штрафа, до бесплатного выхода осталось ${attemptsLeft - 1}`;
    } else if (player.balance >= 50 + this.cashReserve(playerId)) {
      action = 'pay';
      reason = 'последний ход в тюрьме: платим штраф 50 000 ₽, чтобы не терять темп';
    } else {
      action = 'pass';
      reason = 'последний пропуск даёт бесплатный выход — экономим наличные';
    }
    this.logDecision(playerId, `${action === 'pass' ? 'пропустить ход в тюрьме' : action === 'pay' ? 'оплатить штраф 50 000 ₽' : 'использовать карточку освобождения'}: ${reason}.`);
    return action;
  }

  maxOpponentRent(playerId) {
    let maximum = 0;
    for (const opponent of this.state.players) {
      if (opponent.id === playerId || !opponent.active) continue;
      for (const property of this.game.ownedProperties(opponent.id)) {
        maximum = Math.max(maximum, this.game.calculateRent(property.id, opponent.id, { diceTotal: 12 }));
      }
    }
    return maximum;
  }

  hotelAllowed(playerId, propertyId) {
    const property = this.game.propertyState(propertyId);
    if (!property.hotel && property.houses === 4 && this.state.bank.houses < 12) {
      const opponentsHaveMonopoly = this.state.players.some((opponent) => {
        if (opponent.id === playerId || !opponent.active) return false;
        return this.game.ownedProperties(opponent.id).some((item) => {
          const cell = PROPERTY_BY_ID[item.id];
          return cell.type === 'property' && this.game.ownsMonopoly(opponent.id, cell.group);
        });
      });
      const player = this.game.player(playerId);
      // Requested housing-crisis policy: preserve houses while competitors can
      // use them. Exception: a very large cash pile or no competing monopoly.
      if (!opponentsHaveMonopoly || player.balance > 1400) return true;
      if (this.lastHotelBlockTurn !== this.state.turn) {
        this.lastHotelBlockTurn = this.state.turn;
        this.logDecision(playerId, `не обмениваю 4 дома на отель: в банке осталось ${this.state.bank.houses} домов, чтобы не блокировать застройку соперников.`);
      }
      return false;
    }
    return true;
  }

  buildAction(playerId) {
    const player = this.game.player(playerId);
    const candidates = this.game.ownedProperties(playerId)
      .filter((property) => this.game.buildValidation(playerId, property.id).ok)
      .filter((property) => this.hotelAllowed(playerId, property.id))
      .sort((a, b) => {
        const levelA = this.game.buildingLevel(a);
        const levelB = this.game.buildingLevel(b);
        if (levelA !== levelB) return levelA - levelB; // prioritize the path to 3 houses
        const cellA = PROPERTY_BY_ID[a.id];
        const cellB = PROPERTY_BY_ID[b.id];
        return (GROUP_WEIGHTS[cellB.group] || 0) - (GROUP_WEIGHTS[cellA.group] || 0);
      });
    const safety = 120 + this.maxOpponentRent(playerId) * 1.5;
    for (const property of candidates) {
      const cell = PROPERTY_BY_ID[property.id];
      if (player.balance - cell.houseCost < safety && player.balance < 1000) continue;
      const level = this.game.buildingLevel(property);
      const target = level >= 4 ? 'отель' : `${level + 1} дом(а)`;
      this.logDecision(playerId, `строю ${target} на «${cell.name}»: равномерная группа, резерв наличности и ожидаемая рента.`);
      return { type: 'build', propertyId: property.id, reason: `доводим группу до 3 домов, затем улучшаем` };
    }
    return null;
  }

  emergencyAction(playerId) {
    const player = this.game.player(playerId);
    if (player.balance >= 90) return null;
    const building = this.game.ownedProperties(playerId)
      .filter((property) => this.game.sellValidation(playerId, property.id).ok)
      .sort((a, b) => this.game.buildingLevel(b) - this.game.buildingLevel(a))[0];
    if (building) {
      this.logDecision(playerId, `продаю постройку на «${PROPERTY_BY_ID[building.id].name}», чтобы покрыть нехватку наличных.`);
      return { type: 'sell', propertyId: building.id };
    }
    const mortgage = this.game.ownedProperties(playerId)
      .filter((property) => !property.mortgaged && this.game.buildingLevel(property) === 0)
      .sort((a, b) => {
        const weightA = GROUP_WEIGHTS[PROPERTY_BY_ID[a.id].group] || 0;
        const weightB = GROUP_WEIGHTS[PROPERTY_BY_ID[b.id].group] || 0;
        return weightA - weightB;
      })[0];
    if (mortgage) {
      this.logDecision(playerId, `закладываю непрофильный объект «${PROPERTY_BY_ID[mortgage.id].name}» для пополнения резерва.`);
      return { type: 'mortgage', propertyId: mortgage.id };
    }
    return null;
  }

  unmortgageAction(playerId) {
    const player = this.game.player(playerId);
    if (player.balance < 900) return null;
    const candidates = this.game.ownedProperties(playerId)
      .filter((property) => property.mortgaged && this.game.unmortgageValidation(playerId, property.id).ok)
      .sort((a, b) => {
        const cellA = PROPERTY_BY_ID[a.id];
        const cellB = PROPERTY_BY_ID[b.id];
        const monopolyA = cellA.type === 'property' && this.game.ownsMonopoly(playerId, cellA.group) ? 1 : 0;
        const monopolyB = cellB.type === 'property' && this.game.ownsMonopoly(playerId, cellB.group) ? 1 : 0;
        return monopolyB - monopolyA || (GROUP_WEIGHTS[cellB.group] || 0) - (GROUP_WEIGHTS[cellA.group] || 0);
      });
    for (const property of candidates) {
      const validation = this.game.unmortgageValidation(playerId, property.id);
      if (player.balance - validation.amount < this.cashReserve(playerId) && player.balance < 1800) continue;
      this.logDecision(playerId, `выкупаю залог с «${PROPERTY_BY_ID[property.id].name}» за ${money(validation.amount)}, чтобы восстановить ренту.`);
      return { type: 'unmortgage', propertyId: property.id };
    }
    return null;
  }

  makeTrade(playerId) {
    if (this.state.tradeOffersThisTurn >= MAX_TRADE_OFFERS_PER_TURN) return null;
    // Per-bot spacing works for every player count (unlike a global turn
    // modulo, which can exclude a bot forever in a six-player game).
    this.tradeChecks[playerId] = (this.tradeChecks[playerId] || 0) + 1;
    if (this.tradeChecks[playerId] % 4 !== 0) return null;
    const player = this.game.player(playerId);
    const owned = this.game.ownedProperties(playerId).map((property) => property.id);
    for (const group of ['orange', 'red', 'lightblue', 'pink', 'yellow', 'railroad']) {
      const groupIds = GROUP_PROPERTIES[group] || [];
      const missing = groupIds.filter((id) => !owned.includes(id));
      if (missing.length !== 1 || groupIds.length - missing.length < 2) continue;
      const wanted = missing[0];
      const partner = this.state.players.find((opponent) => opponent.active && opponent.id !== playerId && this.game.propertyState(wanted).owner === opponent.id);
      if (!partner) continue;
      const wantedProperty = this.game.propertyState(wanted);
      const cell = PROPERTY_BY_ID[wanted];
      if (cell.type === 'property' && GROUP_PROPERTIES[cell.group].some((id) => this.game.buildingLevel(this.game.propertyState(id)) > 0)) continue;
      const cash = Math.min(Math.floor(cell.price * 0.9), Math.max(0, player.balance - this.cashReserve(playerId)));
      if (cash < 20) continue;
      const trade = {
        initiatorId: playerId,
        partnerId: partner.id,
        initiatorGives: { properties: [], cash, cards: [] },
        partnerGives: { properties: [wanted], cash: 0, cards: [] },
      };
      const ownEvaluation = this.evaluateTrade(trade, playerId);
      if (!ownEvaluation.accept || ownEvaluation.delta < 4) continue;
      if (!partner.isHuman && !this.evaluateTrade(trade, partner.id).accept) continue;
      this.logDecision(playerId, `предлагаю ${partner.name} обмен: ${money(cash)} за «${cell.name}», чтобы завершить группу ${group}.`);
      return { type: 'trade', trade, reason: 'завершение монополии с ожидаемым приростом ценности' };
    }
    return null;
  }

  /** Return one engine action, or null when the bot should end its turn. */
  takeTurnAction(playerId) {
    const emergency = this.emergencyAction(playerId);
    if (emergency) return emergency;
    const build = this.buildAction(playerId);
    if (build) return build;
    const unmortgage = this.unmortgageAction(playerId);
    if (unmortgage) return unmortgage;
    return this.makeTrade(playerId);
  }

  evaluateTrade(trade, playerId) {
    const initiatorIsBot = trade.initiatorId === playerId;
    const gives = initiatorIsBot ? trade.initiatorGives : trade.partnerGives;
    const receives = initiatorIsBot ? trade.partnerGives : trade.initiatorGives;
    const receiverId = initiatorIsBot ? trade.partnerId : trade.initiatorId;
    const player = this.game.player(playerId);
    const receiver = this.game.player(receiverId);
    if (!player || !receiver) return { accept: false, delta: -Infinity, reason: 'Некорректный обмен' };
    const beforeIds = this.game.ownedProperties(playerId).map((property) => property.id);
    const givenIds = gives.properties || [];
    const receivedIds = receives.properties || [];
    const afterIds = beforeIds.filter((id) => !givenIds.includes(id)).concat(receivedIds);
    const beforeCash = player.balance;
    const afterCash = beforeCash - (gives.cash || 0) + (receives.cash || 0);
    const beforeCards = player.jailCards.length;
    const afterCards = beforeCards - (gives.cards || []).length + (receives.cards || []).length;
    const before = this.scorePortfolio(playerId, beforeIds, beforeCash, beforeCards);
    const after = this.scorePortfolio(playerId, afterIds, afterCash, afterCards);
    const delta = after - before;

    // Explicit orange/red guard: never hand a competitor a premium monopoly
    // for a merely comparable nominal price.
    const receiverBefore = new Set(this.game.ownedProperties(receiver.id).map((property) => property.id));
    const receiverAfter = new Set([...receiverBefore].filter((id) => !(initiatorIsBot ? trade.partnerGives.properties || [] : trade.initiatorGives.properties || []).includes(id)).concat(initiatorIsBot ? trade.initiatorGives.properties || [] : trade.partnerGives.properties || []));
    for (const propertyId of givenIds) {
      const cell = PROPERTY_BY_ID[propertyId];
      if (!cell || !['orange', 'red'].includes(cell.group)) continue;
      const groupIds = GROUP_PROPERTIES[cell.group];
      if (groupIds.every((id) => receiverAfter.has(id))) {
        const receivedPremium = receivedIds.some((id) => ['orange', 'red'].includes(PROPERTY_BY_ID[id]?.group));
        if (!receivedPremium && delta < 20) {
          return { accept: false, delta, reason: 'не отдаем премиальную монополию сопернику без сопоставимого выигрыша' };
        }
        if ((receives.cash || 0) < cell.price * 0.25 && !receivedPremium) {
          return { accept: false, delta, reason: 'недостаточная доплата за премиальную группу' };
        }
      }
    }
    const accept = delta >= -1;
    return {
      accept,
      delta,
      reason: accept ? `ожидаемый прирост ценности ${delta.toFixed(1)}` : `ожидаемая потеря ценности ${Math.abs(delta).toFixed(1)}`,
    };
  }

  getHint(playerId) {
    const state = this.state;
    const player = this.game.player(playerId);
    const phase = state.phase;
    const probability = (index) => `${(this.markov.probability(index) * 100).toFixed(2)}%`;
    if (phase === 'awaitingPurchase' && state.pending) {
      const decision = this.decidePurchase(playerId);
      const cell = PROPERTY_BY_ID[state.pending.propertyId];
      return `${decision.buy ? 'Купите' : 'Откажитесь и проведите аукцион'} «${cell.name}» за ${money(cell.price)}. ${decision.reason}. Вероятность стационарного попадания: ${probability(cell.id)}.`;
    }
    if (phase === 'awaitingAuction' && state.auction) {
      if (state.auction.turn !== playerId) return `Сейчас ставка делает ${this.game.player(state.auction.turn).name}. Ваш лимит по этому объекту: ${money(this.auctionMaximum(playerId, state.auction.propertyId))}.`;
      const decision = this.auctionDecision(playerId);
      return decision.pass ? `Пропустите аукцион. ${decision.reason}.` : `Сделайте ставку ${money(decision.bid)}. ${decision.reason}.`;
    }
    if (phase === 'awaitingCard' && state.pendingCard) {
      const deckName = state.pendingCard.deck;
      const deckLabel = deckName === 'chance' ? 'Шанс' : 'Общественная казна';
      const cards = CARDS_BY_DECK[deckName] || [];
      const money_cards = cards.filter((card) => card.effect.type === 'bank');
      const avg = money_cards.reduce((sum, card) => sum + card.effect.amount, 0) / (money_cards.length || 1);
      const move = cards.filter((card) => ['move', 'nearest', 'back'].includes(card.effect.type)).length;
      const jail = cards.filter((card) => card.effect.type === 'jail').length;
      const houses = this.game.ownedProperties(playerId).reduce((sum, property) => sum + (property.hotel ? 0 : property.houses), 0);
      const hotels = this.game.ownedProperties(playerId).filter((property) => property.hotel).length;
      return `Внесите карту «${deckLabel}» — симулятор применит эффект сам. В колоде ${cards.length} карт: перемещения — ${move}, денежные операции — ${money_cards.length} (средний денежный эффект ${avg > 0 ? '+' : ''}${Math.round(avg * 1000).toLocaleString('ru-RU')} ₽), отправка в тюрьму — ${jail}. Ваши постройки: ${houses} домов и ${hotels} отелей, поэтому карты ремонта обойдутся в ${money(houses * (deckName === 'chance' ? 25 : 40) + hotels * (deckName === 'chance' ? 100 : 115))}.`;
    }
    if (phase === 'awaitingJail') {
      const action = this.chooseJailAction(playerId);
      const left = 3 - player.jailTurns;
      const tail = ` Пропущено ходов: ${player.jailTurns}/3, до бесплатного выхода осталось ${left}.`;
      if (action === 'pay') return `Оплатите штраф 50 000 ₽ — сразу освободитесь и бросите кубики в этот же ход.${tail}`;
      if (action === 'card') return `Используйте карточку освобождения из тюрьмы — выход бесплатный.${tail}`;
      return `Нажмите «Пропустить ход»: по домашнему правилу после трёх пропусков вы выходите из тюрьмы без оплаты.${tail}`;
    }
    if (phase === 'awaitingRoll') {
      return state.context.jailRoll ? 'Бросайте кости для выхода из тюрьмы. Дубль освобождает и двигает фишку.' : `Бросайте кости. Ваш текущий резерв — ${money(player.balance)}; ИИ рекомендует сохранять ${money(this.cashReserve(playerId))}.`;
    }
    if (phase === 'awaitingActions') {
      const action = this.takeTurnAction(playerId);
      if (action?.type === 'build') return `Постройте/улучшите «${PROPERTY_BY_ID[action.propertyId].name}». ${action.reason}.`;
      if (action?.type === 'sell') return `Продайте постройку на «${PROPERTY_BY_ID[action.propertyId].name}», чтобы не рисковать банкротством.`;
      if (action?.type === 'mortgage') return `Оформите залог на «${PROPERTY_BY_ID[action.propertyId].name}» для пополнения наличных.`;
      if (action?.type === 'unmortgage') return `Выкупите залог с «${PROPERTY_BY_ID[action.propertyId].name}», чтобы восстановить получение ренты.`;
      if (action?.type === 'trade') return `Рассмотрите обмен: ${action.reason}. Вы также можете завершить ход.`;
      return `Сейчас оптимально завершить ход или вручную провести обмен. Вероятность попадания на улицу Арбат — ${probability(39)}, на оранжевую группу — ${(this.markov.groupProbability('orange') * 100).toFixed(2)}%.`;
    }
    if (phase === 'awaitingTrade') return 'Ожидается ответ на предложение обмена.';
    return 'Ход выполняется автоматически.';
  }
}
