import test from 'node:test';
import assert from 'node:assert/strict';
import { MonopolyGame, MAX_TRADE_OFFERS_PER_TURN } from '../src/engine.js';
import { OptimalAI, MarkovModel } from '../src/ai.js';
import { BOARD, CHANCE_CARDS } from '../src/data.js';

const makeGame = (count = 2) => new MonopolyGame({ playerCount: count, human: false, rng: () => 0.42 });
const setTurn = (game, playerId = 0, phase = 'awaitingActions') => {
  game.state.current = playerId;
  game.state.phase = phase;
  game.state.pending = null;
  game.state.auction = null;
  game.state.pendingTrade = null;
  game.state.context = { doubles: 0, extraRoll: false, sentToJail: false, suppressExtraRoll: false, jailRoll: false, forcedRoll: null, rolls: 0 };
};
const own = (game, playerId, ...ids) => ids.forEach((id) => { game.propertyState(id).owner = playerId; });

test('board, decks and initial bank match the classic setup', () => {
  const game = makeGame(6);
  assert.equal(BOARD.length, 40);
  assert.equal(game.state.properties.length, 28);
  assert.equal(game.state.decks.chance.length, 16);
  assert.equal(game.state.decks.community.length, 16);
  assert.deepEqual(game.state.bank, { houses: 32, hotels: 12 });
  assert.ok(game.state.players.every((player) => player.balance === 1500 && player.active));
});

test('dice movement collects GO and landing on a free property requires a decision', () => {
  const game = makeGame();
  setTurn(game, 0, 'awaitingRoll');
  game.currentPlayer.position = 39;
  game.rollDice([2, 2]);
  assert.equal(game.currentPlayer.position, 3);
  assert.equal(game.currentPlayer.balance, 1700);
  game.currentPlayer.position = 0;
  setTurn(game, 0, 'awaitingRoll');
  game.rollDice([1, 2]);
  assert.equal(game.state.phase, 'awaitingPurchase');
  assert.equal(game.state.pending.propertyId, 3);
  assert.equal(game.buyProperty(0, 3), true);
  assert.equal(game.propertyState(3).owner, 0);
  assert.equal(game.currentPlayer.balance, 1640);
});

test('declining a purchase starts an auction open to every player', () => {
  const game = makeGame(2);
  setTurn(game, 0, 'awaitingPurchase');
  game.state.pending = { type: 'purchase', propertyId: 3 };
  game.declinePurchase(0, 3);
  assert.equal(game.state.phase, 'awaitingAuction');
  assert.equal(game.state.auction.propertyId, 3);
  game.auctionPass(0);
  game.auctionBid(1, 10);
  assert.equal(game.state.phase, 'awaitingActions');
  assert.equal(game.propertyState(3).owner, 1);
  assert.equal(game.player(1).balance, 1490);
});

test('houses are built and sold evenly inside a color group', () => {
  const game = makeGame();
  own(game, 0, 1, 3);
  game.player(0).balance = 5000;
  setTurn(game);
  assert.equal(game.buildHouse(0, 1), true);
  assert.equal(game.canBuild(0, 1), false, 'cannot build a second house before the other property has one');
  assert.equal(game.buildHouse(0, 3), true);
  assert.equal(game.buildHouse(0, 1), true);
  assert.equal(game.propertyState(1).houses, 2);
  assert.equal(game.propertyState(3).houses, 1);
  assert.equal(game.sellBuilding(0, 1), true);
  assert.equal(game.propertyState(1).houses, 1);
});

test('four houses can be exchanged for a hotel even when bank houses are empty', () => {
  const game = makeGame();
  own(game, 0, 1, 3);
  game.propertyState(1).houses = 4;
  game.propertyState(3).houses = 4;
  game.state.bank.houses = 0;
  game.player(0).balance = 5000;
  setTurn(game);
  assert.equal(game.canBuild(0, 1), true);
  game.buildHouse(0, 1);
  assert.equal(game.propertyState(1).hotel, true);
  assert.equal(game.state.bank.houses, 4);
  assert.equal(game.state.bank.hotels, 11);
});

test('mortgage and unmortgage include the 10 percent interest', () => {
  const game = makeGame();
  own(game, 0, 1);
  game.player(0).balance = 1000;
  setTurn(game);
  game.mortgageProperty(0, 1);
  assert.equal(game.propertyState(1).mortgaged, true);
  assert.equal(game.player(0).balance, 1030);
  game.unmortgageProperty(0, 1);
  assert.equal(game.propertyState(1).mortgaged, false);
  assert.equal(game.player(0).balance, 997);
});

test('landing on the jail cell arrests the token', () => {
  const game = makeGame();
  const player = game.currentPlayer;
  player.position = 5;
  setTurn(game, 0, 'awaitingRoll');
  game.rollDice([2, 3]);
  assert.equal(player.position, 10);
  assert.equal(player.inJail, true);
  assert.equal(player.jailTurns, 0);
  assert.equal(game.state.current, 1);
});

test('jail turns are resolved with pass or a 50 000 fine only', () => {
  const game = makeGame();
  const player = game.currentPlayer;
  player.position = 10;
  player.inJail = true;
  setTurn(game, 0, 'awaitingJail');
  assert.throws(() => game.jailAction('roll'), /Неизвестное действие тюрьмы/);

  game.jailAction('pass');
  assert.equal(player.jailTurns, 1);
  assert.equal(player.inJail, true);
  assert.equal(game.state.current, 1);

  setTurn(game, 0, 'awaitingJail');
  game.jailAction('pay');
  assert.equal(player.inJail, false);
  assert.equal(player.jailTurns, 0);
  assert.equal(player.balance, 1450);
  assert.equal(game.state.phase, 'awaitingRoll');
});

test('three skipped jail turns release the token for free with a dice roll', () => {
  const game = makeGame();
  const player = game.currentPlayer;
  player.position = 10;
  player.inJail = true;
  player.jailTurns = 2;
  setTurn(game, 0, 'awaitingJail');
  game.jailAction('pass');
  assert.equal(player.inJail, false);
  assert.equal(player.jailTurns, 0);
  assert.equal(player.balance, 1500);
  assert.notEqual(player.position, 10);
});

test('chance cards return to the bottom and jail cards are retained', () => {
  const game = makeGame();
  const player = game.currentPlayer;
  const card = CHANCE_CARDS.find((item) => item.effect.type === 'jailCard');
  game.state.decks.chance = [{ ...card, effect: { ...card.effect } }];
  game.drawCard(player, 'chance');
  assert.equal(player.jailCards.length, 1);
  assert.equal(game.state.decks.chance.length, 0);
  player.inJail = true;
  setTurn(game, 0, 'awaitingJail');
  game.jailAction('card');
  assert.equal(player.inJail, false);
  assert.equal(player.jailCards.length, 0);
  assert.equal(game.state.decks.chance.length, 1);
});

test('trade transfers assets and enforces two offers per turn', () => {
  const game = makeGame();
  own(game, 0, 1);
  own(game, 1, 3);
  setTurn(game, 0);
  const offer = {
    initiatorId: 0, partnerId: 1,
    initiatorGives: { properties: [1], cash: 0, cards: [] },
    partnerGives: { properties: [3], cash: 0, cards: [] },
  };
  game.createTradeOffer(offer);
  game.respondTrade(true, 1);
  assert.equal(game.propertyState(1).owner, 1);
  assert.equal(game.propertyState(3).owner, 0);
  const reverseOffer = {
    initiatorId: 0, partnerId: 1,
    initiatorGives: { properties: [3], cash: 0, cards: [] },
    partnerGives: { properties: [1], cash: 0, cards: [] },
  };
  game.createTradeOffer(reverseOffer);
  game.respondTrade(false, 1);
  assert.equal(game.state.tradeOffersThisTurn, MAX_TRADE_OFFERS_PER_TURN);
  assert.throws(() => game.createTradeOffer(reverseOffer), /Лимит/);
});

test('bankruptcy transfers assets and ends a two-player game', () => {
  const game = makeGame();
  own(game, 0, 1);
  game.player(0).balance = 0;
  game.payPlayer(game.player(0), game.player(1), 100, 'test debt');
  assert.equal(game.player(0).active, false);
  assert.equal(game.propertyState(1).owner, 1);
  assert.equal(game.state.gameOver, true);
  assert.equal(game.state.winner, 1);
});

test('Markov stationary distribution and AI hints are valid', () => {
  const model = new MarkovModel();
  assert.ok(Math.abs(model.stationary.reduce((sum, value) => sum + value, 0) - 1) < 1e-9);
  assert.ok(model.transition.every((row) => Math.abs(row.reduce((sum, value) => sum + value, 0) - 1) < 1e-9));
  const game = makeGame();
  const ai = new OptimalAI(game);
  setTurn(game, 0, 'awaitingPurchase');
  game.state.pending = { type: 'purchase', propertyId: 16 };
  const decision = ai.decidePurchase(0);
  assert.equal(typeof decision.buy, 'boolean');
  assert.ok(ai.getHint(0).length > 20);
});

test('manual hot-seat mode accepts names and manual dice input', () => {
  const game = new MonopolyGame({ playerCount: 2, manual: true, names: ['Алиса', 'Боб'], rng: () => 0.5 });
  assert.equal(game.state.manual, true);
  assert.ok(game.state.players.every((player) => player.isHuman));
  assert.deepEqual(game.state.players.map((player) => player.name), ['Алиса', 'Боб']);
  setTurn(game, 0, 'awaitingRoll');
  game.currentPlayer.position = 39;
  game.rollDice([2, 2]);
  assert.equal(game.currentPlayer.position, 3);
  assert.equal(game.currentPlayer.balance, 1700);
});

test('manual jail pass skips the turn and the third pass releases for free', () => {
  const game = new MonopolyGame({ playerCount: 2, manual: true, rng: () => 0.5 });
  const player = game.currentPlayer;
  player.position = 10;
  player.inJail = true;
  setTurn(game, 0, 'awaitingJail');
  game.jailAction('pass');
  assert.equal(player.jailTurns, 1);
  assert.equal(player.inJail, true);
  assert.equal(game.state.current, 1);

  // Третий пропуск подряд освобождает без оплаты: rng 0.5 даёт 4 + 4 = 8.
  player.jailTurns = 2;
  setTurn(game, 0, 'awaitingJail');
  game.jailAction('pass');
  assert.equal(player.inJail, false);
  assert.equal(player.jailTurns, 0);
  assert.equal(player.position, 18);
  assert.equal(player.balance, 1500);
});

test('manual jail pay releases at once and keeps the bail cost', () => {
  const game = new MonopolyGame({ playerCount: 2, manual: true, rng: () => 0.5 });
  const player = game.currentPlayer;
  player.position = 10;
  player.inJail = true;
  setTurn(game, 0, 'awaitingJail');
  game.jailAction('pay');
  assert.equal(player.inJail, false);
  assert.equal(player.balance, 1450);
  assert.equal(game.state.phase, 'awaitingRoll');
});

test('position estimate is normalized and reflects the leading player', () => {
  const game = makeGame();
  const initial = game.positionEstimate();
  assert.ok(Math.abs(initial.reduce((sum, row) => sum + row.percentage, 0) - 100) < 1e-9);
  assert.ok(initial.every((row) => row.percentage === 50));
  own(game, 0, 39);
  const later = game.positionEstimate();
  assert.equal(later[0].playerId, 0);
  assert.ok(later[0].percentage > 50);
  assert.ok(Math.abs(later.reduce((sum, row) => sum + row.percentage, 0) - 100) < 1e-9);
});
