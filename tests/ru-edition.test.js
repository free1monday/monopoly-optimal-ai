import test from 'node:test';
import assert from 'node:assert/strict';
import { MonopolyGame } from '../src/engine.js';
import { OptimalAI } from '../src/ai.js';
import {
  BOARD, PROPERTY_BY_ID, CHANCE_CARDS, COMMUNITY_CHEST_CARDS, CARDS_BY_DECK, money, moneyShort,
} from '../src/data.js';

const makeManual = () => new MonopolyGame({
  playerCount: 2, manual: true, names: ['Игрок 1', 'Игрок 2'], cardsAuto: false, rng: () => 0.42,
});

test('русская редакция: московские улицы и рубли на месте классических клеток', () => {
  assert.equal(BOARD[0].name, 'Вперёд');
  assert.equal(BOARD[1].name, 'Житная улица');
  assert.equal(BOARD[11].name, 'Улица Полянка');
  assert.equal(BOARD[13].name, 'Улица Сретенка');
  assert.equal(BOARD[19].name, 'Рублёвское шоссе');
  assert.equal(BOARD[37].name, 'Улица Малая Бронная');
  assert.equal(BOARD[39].name, 'Улица Арбат');
  assert.equal(BOARD[12].name, 'Электростанция');
  assert.equal(BOARD[28].name, 'Водопровод');
  assert.equal(BOARD[5].name, 'Рижская железная дорога');
  assert.equal(BOARD[35].name, 'Ленинградский вокзал');
  assert.equal(BOARD[30].name, 'Отправляйтесь в тюрьму');
  // 28 объектов собственности с классической экономикой
  assert.equal(Object.keys(PROPERTY_BY_ID).length, 28);
  assert.equal(PROPERTY_BY_ID[1].price, 60);
  assert.equal(PROPERTY_BY_ID[39].price, 400);
});

test('денежный формат — рубли, а не доллары', () => {
  assert.equal(money(1500).replace(/\u00a0/g, ' '), '1 500 000 ₽');
  assert.equal(money(60).replace(/\u00a0/g, ' '), '60 000 ₽');
  assert.equal(moneyShort(400).replace(/\u00a0/g, ' '), '400 тыс.');
  assert.equal(money(0).includes('$'), false);
});

test('колоды Шанс и Казна: по 16 карт с короткими подписями для быстрого ввода', () => {
  assert.equal(CHANCE_CARDS.length, 16);
  assert.equal(COMMUNITY_CHEST_CARDS.length, 16);
  assert.equal(CARDS_BY_DECK.chance.length, 16);
  assert.equal(CARDS_BY_DECK.community.length, 16);
  for (const card of [...CHANCE_CARDS, ...COMMUNITY_CHEST_CARDS]) {
    assert.ok(card.text.length > 5, `текст карты ${card.id}`);
    assert.ok(card.short && card.short.length <= 32, `короткая подпись ${card.id}`);
    assert.ok(card.effect && card.effect.type, `эффект ${card.id}`);
  }
  const texts = [...CHANCE_CARDS, ...COMMUNITY_CHEST_CARDS].map((card) => card.text);
  assert.equal(texts.some((text) => /\$/.test(text)), false);
});

test('ручной ввод карты: ожидание ввода, применение эффекта и возврат в фазу действий', () => {
  const game = makeManual();
  game.rollDice([2, 5]);
  assert.equal(game.currentPlayer.position, 7);
  assert.equal(game.state.phase, 'awaitingCard');
  assert.equal(game.state.pendingCard.deck, 'chance');
  const balanceBefore = game.currentPlayer.balance;
  game.cardAction({ id: 'chance-16' }); // +150 000 ₽
  assert.equal(game.state.phase, 'awaitingActions');
  assert.equal(game.currentPlayer.balance, balanceBefore + 150);
  assert.equal(game.state.pendingCard, null);
  // карта ушла в низ колоды, а не осталась в текущей позиции
  assert.equal(game.state.decks.chance[game.state.decks.chance.length - 1].id, 'chance-16');
});

test('карта перемещения в ручном режиме открывает следующее обязательное решение', () => {
  const game = makeManual();
  game.rollDice([2, 5]);
  game.cardAction({ id: 'chance-1' }); // на улицу Арбат
  assert.equal(game.currentPlayer.position, 39);
  assert.equal(game.state.phase, 'awaitingPurchase');
  assert.equal(game.state.pending.propertyId, 39);
});

test('карта «Бесплатное освобождение из тюрьмы» остаётся у игрока', () => {
  const game = makeManual();
  game.rollDice([2, 5]);
  game.cardAction({ id: 'chance-9' });
  assert.equal(game.currentPlayer.jailCards.length, 1);
  assert.equal(game.state.decks.chance.some((card) => card.id === 'chance-9'), false);
  assert.equal(game.state.phase, 'awaitingActions');
});

test('бот-режим по-прежнему тянет карту из колоды автоматически', () => {
  const game = new MonopolyGame({ playerCount: 2, human: false, rng: () => 0.42 });
  game.state.current = 0;
  game.state.phase = 'awaitingRoll';
  game.currentPlayer.position = 0;
  game.rollDice([2, 5]);
  assert.equal(game.state.pendingCard, null);
  assert.notEqual(game.state.phase, 'awaitingCard');
  // карта применилась сразу, без остановки на ручной ввод
  assert.ok(game.state.log.some((entry) => entry.text.includes('вытянул карту')));
});

test('подсказка ИИ работает в фазе ввода карты', () => {
  const game = makeManual();
  const ai = new OptimalAI(game);
  game.rollDice([2, 5]);
  const hint = ai.getHint(0);
  assert.match(hint, /Шанс/);
  assert.match(hint, /16 карт/);
});

test('режим без аукциона: отказ оставляет объект в банке и не запускает торги', () => {
  const game = new MonopolyGame({
    playerCount: 2, manual: true, names: ['Игрок 1', 'Игрок 2'], cardsAuto: false, auction: false, rng: () => 0.42,
  });
  assert.equal(game.state.auctionEnabled, false);
  game.rollDice([1, 2]); // Нагатинская улица, клетка 3
  assert.equal(game.state.phase, 'awaitingPurchase');
  game.declinePurchase(0, 3);
  assert.equal(game.state.phase, 'awaitingActions');
  assert.equal(game.state.auction, null);
  assert.equal(game.propertyState(3).owner, null);
  assert.match(game.state.log[game.state.log.length - 1].text, /аукцион отключён/);
  // ход можно корректно завершить
  game.endTurn();
  assert.equal(game.state.phase, 'awaitingRoll');
  assert.equal(game.state.current, 1);
});

test('по умолчанию аукцион включён и работает как раньше', () => {
  const game = new MonopolyGame({ playerCount: 2, human: false, rng: () => 0.42 });
  assert.equal(game.state.auctionEnabled, true);
  game.state.current = 0;
  game.state.phase = 'awaitingPurchase';
  game.state.pending = { type: 'purchase', propertyId: 3 };
  game.declinePurchase(0, 3);
  assert.equal(game.state.phase, 'awaitingAuction');
  assert.equal(game.state.auction.propertyId, 3);
});

test('бот-партия без аукциона завершается и не содержит фазы торгов', () => {
  let s = 12345;
  const rng = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const game = new MonopolyGame({ playerCount: 4, human: false, rng, auction: false });
  const ai = new OptimalAI(game);
  let guard = 0;
  let auctions = 0;
  while (!game.state.gameOver && guard < 20000) {
    guard += 1;
    const state = game.state;
    if (state.phase === 'awaitingRoll') game.rollDice();
    else if (state.phase === 'awaitingJail') game.jailAction(ai.chooseJailAction(state.current));
    else if (state.phase === 'awaitingPurchase') {
      const decision = ai.decidePurchase(state.current);
      if (decision.buy) game.buyProperty(state.current, state.pending.propertyId);
      else game.declinePurchase(state.current, state.pending.propertyId);
    } else if (state.phase === 'awaitingAuction') { auctions += 1; game.auctionPass(state.auction.turn); }
    else if (state.phase === 'awaitingActions') {
      const action = ai.takeTurnAction(state.current);
      if (!action) game.endTurn();
      else if (action.type === 'build') game.buildHouse(state.current, action.propertyId);
      else if (action.type === 'sell') game.sellBuilding(state.current, action.propertyId);
      else if (action.type === 'mortgage') game.mortgageProperty(state.current, action.propertyId);
      else if (action.type === 'unmortgage') game.unmortgageProperty(state.current, action.propertyId);
      else if (action.type === 'trade') game.createTradeOffer(action.trade);
    } else if (state.phase === 'awaitingTrade') {
      const evaluation = ai.evaluateTrade(state.pendingTrade, state.pendingTrade.partnerId);
      game.respondTrade(evaluation.accept, state.pendingTrade.partnerId);
    } else if (state.phase === 'awaitingCard') {
      game.cardAction(game.state.decks[state.pendingCard.deck][0]);
    } else break;
  }
  assert.equal(auctions, 0);
  assert.ok(guard < 20000, 'партия не должна зацикливаться');
});

test('индикатор позиции: отрыв лидера виден и в десятых долях процента', () => {
  const game = new MonopolyGame({
    playerCount: 2, manual: true, names: ['Игрок 1', 'Игрок 2'], cardsAuto: false, auction: false, rng: () => 0.42,
  });
  const initial = game.positionEstimate();
  assert.ok(initial.every((row) => Math.abs(row.percentage - 50) < 1e-9));

  game.rollDice([1, 2]);
  game.buyProperty(0, 3); // Нагатинская улица
  const later = game.positionEstimate();
  assert.equal(later[0].playerId, 0);
  assert.ok(later[0].percentage > 50, 'покупатель должен выйти вперёд');
  assert.ok(later[0].percentage - later[1].percentage > 0.1, 'отрыв должен быть заметен в десятых');
  assert.ok(Math.abs(later.reduce((sum, row) => sum + row.percentage, 0) - 100) < 1e-9);

  // формат, который использует интерфейс: целые проценты без отрыва, десятые при отрыве
  const format = (value) => {
    const rounded = Math.round(value * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded.toFixed(0)}%` : `${rounded.toFixed(1)}%`;
  };
  assert.equal(format(later[0].percentage), '50.1%');
  assert.equal(format(50), '50%');
});

test('капитал и индикатор позиции не ломаются на вокзалах и коммунальных клетках', () => {
  const game = new MonopolyGame({ playerCount: 2, human: false, rng: () => 0.42 });
  game.propertyState(5).owner = 0;  // Рижская железная дорога (нет houseCost)
  game.propertyState(12).owner = 0; // Электростанция (нет houseCost)
  game.propertyState(28).owner = 0; // Водопровод
  assert.equal(Number.isFinite(game.netWorth(0)), true);
  assert.equal(game.netWorth(0), 1500 + 200 + 150 + 150);
  const estimate = game.positionEstimate();
  assert.ok(estimate.every((row) => Number.isFinite(row.percentage)));
  assert.ok(Math.abs(estimate.reduce((sum, row) => sum + row.percentage, 0) - 100) < 1e-9);
  assert.equal(estimate[0].playerId, 0);
  assert.ok(estimate[0].percentage > 50);

  // Смешанный случай: и дома, и заложенный вокзал.
  game.propertyState(1).owner = 0;
  game.propertyState(1).houses = 2;
  game.propertyState(25).owner = 0;
  game.propertyState(25).mortgaged = true;
  assert.equal(Number.isFinite(game.netWorth(0)), true);
});
