import test from 'node:test';
import assert from 'node:assert/strict';
import { MonopolyGame } from '../src/engine.js';
import { OptimalAI } from '../src/ai.js';

test('six bots can complete a full game without an infinite action loop', () => {
  let seed = 123456789;
  const rng = () => {
    seed = (1103515245 * seed + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const game = new MonopolyGame({ playerCount: 6, human: false, rng });
  const ai = new OptimalAI(game);
  let actions = 0;
  while (!game.state.gameOver && actions < 5000) {
    const state = game.state;
    const player = game.currentPlayer;
    if (state.phase === 'awaitingRoll') game.rollDice();
    else if (state.phase === 'awaitingJail') game.jailAction(ai.chooseJailAction(player.id));
    else if (state.phase === 'awaitingPurchase') {
      const decision = ai.decidePurchase(player.id);
      if (decision.buy) game.buyProperty(player.id, state.pending.propertyId);
      else game.declinePurchase(player.id, state.pending.propertyId);
    } else if (state.phase === 'awaitingAuction') {
      const bidder = game.player(state.auction.turn);
      const decision = ai.auctionDecision(bidder.id);
      if (decision.pass) game.auctionPass(bidder.id);
      else game.auctionBid(bidder.id, decision.bid);
    } else if (state.phase === 'awaitingActions') {
      const action = ai.takeTurnAction(player.id);
      if (!action) game.endTurn();
      else if (action.type === 'build') game.buildHouse(player.id, action.propertyId);
      else if (action.type === 'sell') game.sellBuilding(player.id, action.propertyId);
      else if (action.type === 'mortgage') game.mortgageProperty(player.id, action.propertyId);
      else if (action.type === 'unmortgage') game.unmortgageProperty(player.id, action.propertyId);
      else if (action.type === 'trade') game.createTradeOffer(action.trade);
    } else if (state.phase === 'awaitingTrade') {
      const offer = state.pendingTrade;
      const responder = game.player(offer.partnerId);
      game.respondTrade(ai.evaluateTrade(offer, responder.id).accept, responder.id);
    } else {
      assert.fail(`Unknown phase: ${state.phase}`);
    }
    actions += 1;
  }
  assert.equal(game.state.gameOver, true, 'bot simulation did not finish within the safety cap');
  assert.equal(game.activePlayers().length, 1);
  assert.ok(actions < 5000);
});
