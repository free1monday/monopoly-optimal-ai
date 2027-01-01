import {
  BOARD, PROPERTY_BY_ID, GROUPS, GROUP_PROPERTIES, GROUP_WEIGHTS, CARDS_BY_DECK,
  money, moneyShort,
} from './data.js';
import { MonopolyGame, MAX_TRADE_OFFERS_PER_TURN } from './engine.js';
import { OptimalAI } from './ai.js';

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? '').replace(/[&<>'"]/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
}[character]));
const PHASES = {
  awaitingRoll: 'Ожидается бросок', awaitingJail: 'Решение по тюрьме',
  awaitingPurchase: 'Покупка или аукцион', awaitingCard: 'Ввод карты Шанс / Казна',
  awaitingAuction: 'Аукцион',
  awaitingActions: 'Управление активами', awaitingTrade: 'Ответ на обмен',
  gameOver: 'Партия завершена',
};
const DIE_FACES = [1, 2, 3, 4, 5, 6];

/** Ближайшая клетка по ходу движения — подсказка «на какое поле». */
function nearestLanding(fromId, steps) {
  const target = (fromId + steps + 40) % 40;
  return { id: target, cell: BOARD[target], passedGo: fromId + steps >= 40 };
}
const SPEEDS = [1400, 700, 300, 80, 0];
const SPEED_LABELS = ['Медленно', 'Неторопливо', 'Обычная', 'Быстро', 'Мгновенно'];

function boardPosition(id) {
  if (id <= 10) return { row: 11, col: id + 1, side: 'bottom' };
  if (id <= 19) return { row: 21 - id, col: 11, side: 'right' };
  if (id <= 30) return { row: 1, col: 31 - id, side: 'top' };
  return { row: id - 29, col: 1, side: 'left' };
}

function initials(player) {
  if (player.isHuman) return player.name === 'Вы' ? 'В' : String(player.id + 1);
  return player.name.replace('Бот ', '');
}

function levelLabel(game, property) {
  if (property.hotel) return '🏨';
  return property.houses ? `🏠${property.houses}` : '';
}

export class GameUI {
  constructor() {
    this.game = null;
    this.ai = null;
    this.timer = null;
    this.speed = 2;
    this.modalType = null;
    this.modalKey = '';
    this.logLimit = 90;
    this.toastTimer = null;
    this.dieValues = [1, 1];
    this.diceEntryKey = '';
    this.auctionRule = 'off';
    this.nameValues = Array.from({ length: 6 }, (_, index) => `Игрок ${index + 1}`);
    this.elements = {
      lobby: $('#lobby'), game: $('#game'), board: $('#board'), players: $('#players'),
      turn: $('#turn-banner'), dice: $('#dice-panel'), actions: $('#action-panel'),
      log: $('#log'), bank: $('#bank-chip'), round: $('#round-label'), phase: $('#phase-label'),
      position: $('#position-indicator'), modalBackdrop: $('#modal-backdrop'), modal: $('#modal'), toast: $('#toast'),
      newGame: $('#new-game-button'),
    };
    this.bindEvents();
    this.updateSpeedLabel();
    this.renderLobbySettings();
  }

  bindEvents() {
    $('#start-game').addEventListener('click', () => this.startGame());
    $('#game-mode').addEventListener('change', () => this.renderLobbySettings());
    $('#player-count').addEventListener('change', () => this.renderLobbySettings());
    $('#auction-mode').addEventListener('click', (event) => {
      const button = event.target.closest('[data-auction]');
      if (!button) return;
      this.auctionRule = button.dataset.auction;
      this.renderLobbySettings();
    });
    $('#player-names').addEventListener('input', (event) => {
      const input = event.target.closest('[data-player-name]');
      if (input) this.nameValues[Number(input.dataset.playerName)] = input.value;
    });
    $('#speed').addEventListener('input', (event) => {
      this.speed = Number(event.target.value);
      this.updateSpeedLabel();
    });
    this.elements.newGame.addEventListener('click', () => this.showLobby());
    this.elements.board.addEventListener('click', (event) => {
      const cell = event.target.closest('.board-cell');
      if (cell) this.openPropertyDetails(Number(cell.dataset.cellId));
    });
    this.elements.actions.addEventListener('click', (event) => {
      const button = event.target.closest('[data-action]');
      if (button) this.handleAction(button.dataset.action);
    });
    this.elements.actions.addEventListener('click', (event) => {
      const dieButton = event.target.closest('[data-die]');
      if (dieButton) this.pickDie(Number(dieButton.dataset.die), Number(dieButton.dataset.value));
    });
    this.elements.actions.addEventListener('change', (event) => {
      const input = event.target.closest('#die-one, #die-two');
      if (!input) return;
      const value = Math.round(Number(input.value));
      if (Number.isInteger(value) && value >= 1 && value <= 6) {
        this.dieValues[input.id === 'die-one' ? 0 : 1] = value;
        this.syncManualDice();
      }
    });
    this.elements.actions.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target.matches('#action-panel .die-btn, #action-panel .dice-entry')) {
        event.preventDefault();
        this.handleAction('manual-roll');
      }
    });
    this.elements.modal.addEventListener('click', (event) => this.handleModalClick(event));
    this.elements.modal.addEventListener('click', (event) => {
      const button = event.target.closest('[data-action]');
      if (button) this.handleAction(button.dataset.action);
    });
    this.elements.modal.addEventListener('submit', (event) => this.handleModalSubmit(event));
    this.elements.modal.addEventListener('change', (event) => {
      if (event.target.id === 'trade-partner') this.openTradeModal(Number(event.target.value));
    });
    $('#clear-log-view').addEventListener('click', () => {
      this.logLimit = this.logLimit === 90 ? 300 : 90;
      $('#clear-log-view').textContent = this.logLimit === 90 ? 'только недавние' : 'показать все';
      this.renderLog();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.modalType === 'custom') {
        this.closeModal();
        this.render();
      }
    });
  }

  isManual() { return Boolean(this.game?.state.manual); }
  auctionEnabled() { return this.game?.state.auctionEnabled !== false; }

  renderLobbySettings() {
    const manual = $('#game-mode').value === 'manual';
    const auctionOn = this.auctionRule === 'on';
    const auctionNote = $('#lobby-rule-auction');
    if (auctionNote) {
      auctionNote.textContent = auctionOn ? '✓ Обязательные аукционы' : '✓ Без аукциона: отказ = объект в банке';
      auctionNote.classList.toggle('rule-off', !auctionOn);
    }
    document.querySelectorAll('#auction-mode .seg-btn').forEach((button) => {
      const active = button.dataset.auction === this.auctionRule;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    $('#manual-settings').hidden = !manual;
    const observer = $('#observer-mode');
    observer.disabled = manual;
    if (manual) observer.checked = false;
    const count = Number($('#player-count').value);
    $('#player-names').innerHTML = Array.from({ length: count }, (_, index) => `
      <label>Игрок ${index + 1}
        <input data-player-name="${index}" type="text" maxlength="24" value="${esc(this.nameValues[index])}" aria-label="Название игрока ${index + 1}">
      </label>`).join('');
  }

  updateSpeedLabel() { $('#speed-label').textContent = SPEED_LABELS[this.speed]; }
  delay() { return SPEEDS[this.speed]; }

  startGame() {
    const playerCount = Number($('#player-count').value);
    const manual = $('#game-mode').value === 'manual';
    const human = manual ? false : !$('#observer-mode').checked;
    const names = manual ? this.nameValues.slice(0, playerCount) : [];
    this.speed = Number($('#speed').value);
    const auction = this.auctionRule === 'on';
    this.game = new MonopolyGame({ playerCount, human, manual, names, cardsAuto: !manual, auction });
    this.ai = new OptimalAI(this.game);
    this.elements.lobby.hidden = true;
    this.elements.game.hidden = false;
    this.elements.newGame.hidden = false;
    this.closeModal();
    this.render();
    if (!manual) this.queue(250);
  }

  showLobby() {
    if (this.game && !this.game.state.gameOver && !window.confirm('Завершить текущую партию и вернуться в лобби?')) return;
    clearTimeout(this.timer);
    this.game = null;
    this.ai = null;
    this.elements.game.hidden = true;
    this.elements.lobby.hidden = false;
    this.elements.newGame.hidden = true;
    this.elements.position.hidden = true;
    this.closeModal();
    this.renderLobbySettings();
  }

  queue(delay = this.delay()) {
    clearTimeout(this.timer);
    if (!this.game || this.game.state.gameOver) return;
    this.timer = setTimeout(() => this.loop(), delay);
  }

  isHumanDecision() {
    const state = this.game?.state;
    if (!state || state.gameOver) return false;
    if (state.phase === 'awaitingTrade' && state.pendingTrade) {
      return this.game.player(state.pendingTrade.partnerId).isHuman;
    }
    if (state.phase === 'awaitingAuction' && state.auction) {
      return this.game.player(state.auction.turn).isHuman;
    }
    const player = this.game.currentPlayer;
    return player.isHuman && ['awaitingRoll', 'awaitingJail', 'awaitingPurchase', 'awaitingCard', 'awaitingActions'].includes(state.phase);
  }

  loop() {
    if (!this.game || this.game.state.gameOver) {
      this.render();
      return;
    }
    if (this.isHumanDecision()) {
      this.render();
      return;
    }
    this.performBotAction();
    this.render();
    if (!this.game.state.gameOver && !this.isHumanDecision()) this.queue();
  }

  performBotAction() {
    const state = this.game.state;
    try {
      if (state.phase === 'awaitingRoll') {
        if (this.game.currentPlayer.isHuman) return false;
        this.game.rollDice();
        return true;
      }
      if (state.phase === 'awaitingJail') {
        const player = this.game.currentPlayer;
        if (player.isHuman) return false;
        if (state.context.jailTurnOver) this.game.endTurn();
        else this.game.jailAction(this.ai.chooseJailAction(player.id));
        return true;
      }
      if (state.phase === 'awaitingPurchase') {
        const player = this.game.currentPlayer;
        if (player.isHuman) return false;
        const decision = this.ai.decidePurchase(player.id);
        if (decision.buy) this.game.buyProperty(player.id, state.pending.propertyId);
        else this.game.declinePurchase(player.id, state.pending.propertyId);
        return true;
      }
      if (state.phase === 'awaitingAuction') {
        const bidder = this.game.player(state.auction.turn);
        if (bidder.isHuman) return false;
        const decision = this.ai.auctionDecision(bidder.id);
        if (decision.pass) this.game.auctionPass(bidder.id);
        else this.game.auctionBid(bidder.id, decision.bid);
        return true;
      }
      if (state.phase === 'awaitingActions') {
        const player = this.game.currentPlayer;
        if (player.isHuman) return false;
        const action = this.ai.takeTurnAction(player.id);
        if (!action) this.game.endTurn();
        else if (action.type === 'build') this.game.buildHouse(player.id, action.propertyId);
        else if (action.type === 'sell') this.game.sellBuilding(player.id, action.propertyId);
        else if (action.type === 'mortgage') this.game.mortgageProperty(player.id, action.propertyId);
        else if (action.type === 'unmortgage') this.game.unmortgageProperty(player.id, action.propertyId);
        else if (action.type === 'trade') this.game.createTradeOffer(action.trade);
        return true;
      }
      if (state.phase === 'awaitingTrade' && state.pendingTrade) {
        const offer = state.pendingTrade;
        const responder = this.game.player(offer.partnerId);
        if (responder.isHuman) return false;
        const evaluation = this.ai.evaluateTrade(offer, responder.id);
        this.game.respondTrade(evaluation.accept, responder.id);
        return true;
      }
    } catch (error) {
      this.recoverBotAction(error);
      return true;
    }
    return false;
  }

  recoverBotAction(error) {
    const state = this.game.state;
    this.game.log(`Защита хода: ${error.message}`, 'system');
    try {
      if (state.phase === 'awaitingPurchase' && state.pending) {
        this.game.declinePurchase(this.game.currentPlayer.id, state.pending.propertyId);
      } else if (state.phase === 'awaitingAuction' && state.auction) {
        this.game.auctionPass(state.auction.turn);
      } else if (state.phase === 'awaitingJail') {
        this.game.jailAction('roll');
      } else if (state.phase === 'awaitingTrade' && state.pendingTrade) {
        this.game.respondTrade(false, state.pendingTrade.partnerId);
      } else {
        state.context.extraRoll = false;
        state.phase = 'awaitingActions';
        this.game.endTurn();
      }
    } catch (recoveryError) {
      // Last-resort progress guarantee: never spin on the same invalid phase.
      this.game.log(`Восстановление хода: ${recoveryError.message}`, 'system');
      state.pending = null;
      state.auction = null;
      state.pendingTrade = null;
      state.context.extraRoll = false;
      this.game.advanceTurn();
    }
  }

  afterHumanAction() {
    this.render();
    if (!this.isHumanDecision()) this.queue(120);
  }

  handleAction(action) {
    if (!this.game) return;
    try {
      if (action === 'roll') this.game.rollDice();
      else if (action === 'manual-roll') {
        const first = this.dieValues[0];
        const second = this.dieValues[1];
        if (!Number.isInteger(first) || !Number.isInteger(second) || first < 1 || first > 6 || second < 1 || second > 6) {
          throw new Error('Введите значения обоих кубиков от 1 до 6');
        }
        this.game.rollDice([first, second]);
      } else if (action === 'end-turn') this.game.endTurn();
      else if (action === 'open-purchase') this.openPurchaseModal();
      else if (action === 'open-card') this.openCardModal();
      else if (action === 'open-jail') this.openJailModal();
      else if (action === 'jail-pass-modal') this.game.jailAction('pass');
      else if (action === 'jail-pay-modal') this.game.jailAction('pay');
      else if (action === 'jail-card-modal') this.game.jailAction('card');
      else if (action === 'open-auction') this.openAuctionModal();
      else if (action === 'open-build') this.openBuildModal();
      else if (action === 'open-mortgage') this.openMortgageModal();
      else if (action === 'open-trade') this.openTradeModal();
      else if (action === 'hint') this.openHint();
      else if (action === 'new-game') this.showLobby();
      else return;
      this.afterHumanAction();
    } catch (error) {
      this.toast(error.message);
    }
  }

  pickDie(index, value) {
    if (!Number.isInteger(value) || value < 1 || value > 6) return;
    this.dieValues[index] = value;
    this.syncManualDice();
  }

  /** Быстрое обновление кнопок кубиков без перерисовки всей панели. */
  syncManualDice() {
    const [d1, d2] = this.dieValues;
    document.querySelectorAll('#action-panel .die-btn').forEach((button) => {
      const active = Number(button.dataset.value) === this.dieValues[Number(button.dataset.die)];
      button.classList.toggle('active', active);
    });
    const one = $('#die-one');
    const two = $('#die-two');
    if (one) one.value = d1;
    if (two) two.value = d2;
    const submit = document.querySelector('#action-panel [data-action="manual-roll"]');
    if (submit) submit.textContent = `Внести бросок ${d1} + ${d2}`;
    const preview = document.querySelector('#action-panel .dice-preview');
    if (preview && this.game) {
      const next = nearestLanding(this.game.currentPlayer.position, d1 + d2);
      preview.textContent = `Сумма ${d1 + d2} → поле ${next.id} «${next.cell?.name || ''}»${next.passedGo ? ' · проход «Вперёд» +200 000 ₽' : ''}`;
    }
  }

  /** Кнопка подсказки AI внутри обязательного окна. */
  hintButton(label = 'Показать оптимальное решение AI') {
    return `<button class="button hint-button" type="button" data-action="hint">${esc(label)}</button>`;
  }

  /** Кнопки быстрого ввода стандартных карт «Шанс» и «Казна». */
  cardButtons(deckName) {
    const cards = CARDS_BY_DECK[deckName] || [];
    return cards.map((card, index) => `<button class="card-option" type="button" data-card-id="${esc(card.id)}" data-card-deck="${esc(deckName)}">
        <span class="card-option-index">${index + 1}</span><span class="card-option-text">${esc(card.text)}</span>
      </button>`).join('');
  }

  render() {
    if (!this.game) return;
    this.renderPositionIndicator();
    this.renderBoard();
    this.renderPlayers();
    this.renderTurn();
    this.renderActions();
    this.renderLog();
    this.elements.bank.textContent = `Банк: ${this.game.state.bank.houses} дома · ${this.game.state.bank.hotels} отелей`;
    this.elements.round.textContent = `Раунд ${this.game.state.round} · ход ${this.game.state.turn}`;
    this.elements.phase.textContent = PHASES[this.game.state.phase] || this.game.state.phase;
    this.syncRequiredModal();
  }

  renderPositionIndicator() {
    if (!this.game) {
      this.elements.position.hidden = true;
      return;
    }
    const estimates = this.game.positionEstimate();
    const hasLeader = Boolean(estimates[0]?.active && estimates[0].percentage > (estimates[1]?.percentage || 0) + 0.05);
    this.elements.position.hidden = false;
    this.elements.position.title = 'Приблизительная оценка на основе капитала и ожидаемой ренты. Это не статистическая вероятность победы.';
    this.elements.position.innerHTML = `<span class="position-title">Позиция</span>${estimates.map((row, index) => `
      <span class="position-chip ${hasLeader && index === 0 ? 'leader' : ''} ${!row.active ? 'inactive' : ''}" style="--player-color:${row.color}">
        <i></i>${esc(row.name)} <strong>${row.percentage.toFixed(0)}%</strong>${hasLeader && index === 0 ? ' <span>лидер</span>' : ''}
      </span>`).join('')}`;
  }

  renderBoard() {
    const state = this.game.state;
    const cells = BOARD.map((cell) => {
      const position = boardPosition(cell.id);
      const property = cell.price ? this.game.propertyState(cell.id) : null;
      const owner = property?.owner !== null && property?.owner !== undefined ? this.game.player(property.owner) : null;
      const tokens = state.players.filter((player) => player.active && player.position === cell.id);
      const groupColor = cell.group ? GROUPS[cell.group].color : 'transparent';
      const classes = ['board-cell', position.side];
      if (cell.type !== 'property' && cell.type !== 'railroad' && cell.type !== 'utility') classes.push('corner');
      const name = cell.short || cell.name;
      const price = cell.price ? `<span class="cell-price">${moneyShort(cell.price)}</span>` : '';
      const ownerMarker = owner ? `<span class="owner-marker" style="background:${owner.color}" title="${esc(owner.name)}"></span>` : '';
      const buildings = property && this.game.buildingLevel(property) ? `<span class="buildings">${levelLabel(this.game, property)}</span>` : '';
      const tokenHtml = tokens.map((player) => `<span class="token" style="background:${player.color}" title="${esc(player.name)}">${esc(initials(player))}</span>`).join('');
      return `<div class="${classes.join(' ')}" data-cell-id="${cell.id}" style="grid-row:${position.row};grid-column:${position.col}" title="${esc(cell.name)}">
        <span class="color-strip" style="--group-color:${groupColor}"></span>
        <div class="cell-inner"><span class="cell-number">${cell.id}</span><span class="cell-name">${esc(name)}</span>${price}<span class="cell-meta">${ownerMarker}${buildings}</span></div>
        <div class="tokens">${tokenHtml}</div>
      </div>`;
    }).join('');
    const current = this.game.currentPlayer;
    const center = `<div class="board-center">
      <div class="center-logo">MONO<span>POLY</span></div>
      <h2>${state.gameOver ? 'Партия завершена' : `Ход: ${esc(current.name)}`}</h2>
      <p>${state.gameOver ? `Победитель: ${esc(this.game.player(state.winner)?.name || '—')}` : PHASES[state.phase]}</p>
      <div class="center-dice"><span class="die">${state.dice[0]}</span><span class="die">${state.dice[1]}</span></div>
      <p class="center-note">Марковская модель · 40 клеток<br>32 дома · 12 отелей · 16 + 16 карт</p>
    </div>`;
    this.elements.board.innerHTML = cells + center;
  }

  renderPlayers() {
    const state = this.game.state;
    this.elements.players.innerHTML = state.players.map((player) => {
      const owned = this.game.ownedProperties(player.id);
      const assets = owned.map((property) => {
        const cell = PROPERTY_BY_ID[property.id];
        return `<span class="asset-chip ${property.mortgaged ? 'mortgaged' : ''}" style="--chip-color:${GROUPS[cell.group].color}" title="${esc(cell.name)}">${esc(cell.short)} ${levelLabel(this.game, property)}</span>`;
      }).join('');
      const status = [
        player.inJail ? `тюрьма · пропущено ${player.jailTurns}/3` : `клетка ${player.position}`,
        player.jailCards.length ? `карточек выхода: ${player.jailCards.length}` : '',
        `капитал: ${money(this.game.netWorth(player.id))}`,
      ].filter(Boolean).join(' · ');
      return `<article class="player-card ${state.current === player.id && !state.gameOver ? 'current' : ''} ${!player.active ? 'inactive' : ''}">
        <div class="player-top"><span class="player-token" style="background:${player.color}">${esc(initials(player))}</span><span class="player-name">${esc(player.name)} ${player.isHuman ? `<span class="jail-badge">${this.isManual() ? 'игрок' : 'человек'}</span>` : '<span class="jail-badge">AI</span>'}${player.inJail ? '<span class="jail-badge">тюрьма</span>' : ''}</span><span class="player-balance">${money(player.balance)}</span></div>
        <p class="player-sub">${esc(status)}</p><div class="player-assets">${assets || '<span class="asset-chip">пока без активов</span>'}</div>
      </article>`;
    }).join('');
  }

  renderTurn() {
    const state = this.game.state;
    if (state.gameOver) {
      const winner = this.game.player(state.winner);
      this.elements.turn.innerHTML = `<span class="turn-kicker">РЕЗУЛЬТАТ</span><h2>${winner ? `${esc(winner.name)} победил!` : 'Ничья'}</h2><p>Последний активный игрок остаётся в партии.</p>`;
    } else {
      const player = this.game.currentPlayer;
      this.elements.turn.innerHTML = `<span class="turn-kicker">ТЕКУЩИЙ ХОД · ${player.isHuman ? 'ЧЕЛОВЕК' : 'OPTIMALAI'}</span><h2>${esc(player.name)}</h2><p>${PHASES[state.phase] || state.phase}${player.inJail ? ' · игрок в тюрьме' : ''}</p>`;
    }
    this.elements.dice.innerHTML = `<div class="mini-dice"><span class="die">${state.dice[0]}</span><span class="die">${state.dice[1]}</span></div><span>Сумма: <strong>${state.dice[0] + state.dice[1]}</strong>${state.context.doubles ? ` · дублей подряд: ${state.context.doubles}` : ''}</span>`;
  }

  renderActions() {
    const state = this.game.state;
    if (state.gameOver) {
      this.elements.actions.innerHTML = '<p>Партия завершена. Начните новую игру, чтобы проверить другой баланс ботов.</p><div class="action-buttons"><button class="button button-primary" data-action="new-game">Новая игра</button></div>';
      return;
    }
    const player = this.game.currentPlayer;
    if (!player.isHuman) {
      this.elements.actions.innerHTML = `<p>${esc(player.name)} выполняет ход по модели Markov / EV. Решения и причина записываются в лог.</p><div class="action-buttons"><span class="asset-chip">автоматический ход</span></div>`;
      return;
    }
    let content = '';
    if (state.phase === 'awaitingRoll') {
      if (this.isManual()) {
        const [first, second] = this.dieValues;
        const diceKey = `${state.turn}-${state.current}-${state.context.jailRoll ? 'jail' : 'free'}`;
        if (this.diceEntryKey !== diceKey) {
          this.diceEntryKey = diceKey;
          this.dieValues = [1, 1];
        }
        const [d1, d2] = this.dieValues;
        const next = nearestLanding(player.position, d1 + d2);
        const predicted = next.cell
          ? `Сумма ${d1 + d2} → поле ${next.id} «${next.cell.name}»${next.passedGo ? ' · проход «Вперёд» +200 000 ₽' : ''}`
          : `Сумма ${d1 + d2}`;
        content = `<p>${state.context.jailRoll ? 'Внесите результат броска: дубль освобождает из тюрьмы и двигает фишку.' : 'Бросьте кубики вживую и внесите оба значения в симулятор.'}</p>
          <div class="dice-entry">
            <div class="die-row"><span class="die-label">Кубик 1</span><div class="die-buttons">${DIE_FACES.map((face) => `<button class="die-btn ${d1 === face ? 'active' : ''}" type="button" data-die="0" data-value="${face}">${face}</button>`).join('')}</div></div>
            <div class="die-row"><span class="die-label">Кубик 2</span><div class="die-buttons">${DIE_FACES.map((face) => `<button class="die-btn ${d2 === face ? 'active' : ''}" type="button" data-die="1" data-value="${face}">${face}</button>`).join('')}</div></div>
            <input id="die-one" type="number" min="1" max="6" step="1" value="${d1}" required aria-label="Кубик 1">
            <input id="die-two" type="number" min="1" max="6" step="1" value="${d2}" required aria-label="Кубик 2">
            <button class="button button-primary" data-action="manual-roll">Внести бросок ${d1} + ${d2}</button>
          </div>
          <p class="dice-preview">${esc(predicted)}</p>
          <div class="action-buttons"><button class="button hint-button" data-action="hint">Показать оптимальное решение AI</button></div>`;
      } else {
        content = `<p>${state.context.jailRoll ? 'Попытка выбросить дубль для выхода из тюрьмы.' : 'Бросьте две кости, чтобы продолжить ход.'}</p><div class="action-buttons"><button class="button button-primary" data-action="roll">Бросить кости</button><button class="button hint-button" data-action="hint">Подсказка AI</button></div>`;
      }
    } else if (state.phase === 'awaitingJail' && state.context.jailTurnOver) {
      const jailLeft = 3 - player.jailTurns;
      content = `<p><strong>Вы в тюрьме.</strong> Дубль не выпал — ход в тюрьме потрачен, пропущено ${player.jailTurns}/3.${jailLeft <= 1 ? ' Следующий пропуск освободит бесплатно.' : ` До бесплатного выхода осталось: ${jailLeft}.`}</p>
        <div class="action-buttons">
          <button class="button button-primary" data-action="end-turn">Завершить ход</button>
          <button class="button hint-button" data-action="hint">Подсказка AI</button>
        </div>`;
    } else if (state.phase === 'awaitingJail') {
      const jailLeft = 3 - player.jailTurns;
      content = `<p><strong>Вы в тюрьме.</strong> Пропущено ходов: ${player.jailTurns}/3.${jailLeft <= 1 ? ' Следующий пропуск освобождает бесплатно.' : ` До бесплатного выхода осталось: ${jailLeft}.`}</p>
        <div class="action-buttons">
          <button class="button button-primary" data-action="jail-pass-modal">${jailLeft <= 1 ? 'Пропустить ход — и вы свободны' : `Пропустить ход (${player.jailTurns + 1}/3)`}</button>
          <button class="button" data-action="jail-pay-modal" ${player.balance < 50 ? 'disabled' : ''}>Внести залог ${money(50)}</button>
          ${player.jailCards.length ? '<button class="button" data-action="jail-card-modal">Использовать карточку</button>' : ''}
          <button class="button hint-button" data-action="hint">Подсказка AI</button>
        </div>`;
    } else if (state.phase === 'awaitingCard') {
      content = `<p>${state.pendingCard?.deck === 'chance' ? 'Выпала клетка «Шанс».' : 'Выпала клетка «Общественная казна».'} Внесите вытянутую карту — симулятор применит её эффект.</p><div class="action-buttons"><button class="button button-primary" data-action="open-card">Внести карту</button><button class="button hint-button" data-action="hint">Подсказка AI</button></div>`;
    } else if (state.phase === 'awaitingPurchase') {
      content = `<p>${this.auctionEnabled() ? 'Свободный объект ждёт решения. «Пас» запускает обязательный аукцион.' : 'Свободный объект ждёт решения. Аукцион отключён: при отказе объект остаётся в банке.'}</p><div class="action-buttons"><button class="button button-primary" data-action="open-purchase">Решить покупку</button><button class="button hint-button" data-action="hint">Подсказка AI</button></div>`;
    } else if (state.phase === 'awaitingAuction') {
      const humanTurn = state.auction && state.auction.turn === player.id;
      content = `<p>${humanTurn ? 'Ваша очередь ставки на аукционе.' : `${esc(this.game.player(state.auction?.turn)?.name || 'Бот')} делает ставку.`}</p><div class="action-buttons">${humanTurn ? '<button class="button button-primary" data-action="open-auction">Ставка / пас</button>' : ''}<button class="button hint-button" data-action="hint">Подсказка AI</button></div>`;
    } else if (state.phase === 'awaitingActions') {
      content = `<p>${state.context.extraRoll ? 'Выпал дубль — можно бросить кубики ещё раз.' : 'Можно улучшить активы, оформить залог или предложить обмен.'} Предложений ботов за ход: ${state.tradeOffersThisTurn}/${MAX_TRADE_OFFERS_PER_TURN}.</p><div class="action-buttons"><button class="button button-primary" data-action="end-turn">${state.context.extraRoll ? 'Бросить ещё раз · дубль' : 'Завершить ход'}</button><button class="button" data-action="open-build">Дома / отели</button><button class="button" data-action="open-mortgage">Залог</button><button class="button" data-action="open-trade">Обмен</button><button class="button hint-button" data-action="hint">Подсказка AI</button></div>`;
    } else if (state.phase === 'awaitingTrade') {
      content = '<p>Ожидается ответ на предложение обмена.</p>';
    } else {
      content = '<p>Следуйте подсказкам движка.</p>';
    }
    this.elements.actions.innerHTML = content;
  }

  renderLog() {
    const entries = this.game.state.log.slice(-this.logLimit);
    this.elements.log.innerHTML = entries.map((entry) => `<div class="log-entry ${esc(entry.type)}"><span class="log-turn">${entry.turn}</span><span class="log-text">${esc(entry.text)}</span></div>`).join('');
    this.elements.log.scrollTop = this.elements.log.scrollHeight;
  }

  syncRequiredModal() {
    const state = this.game.state;
    let required = null;
    if (!state.gameOver && this.game.currentPlayer.isHuman) {
      if (state.phase === 'awaitingCard' && state.pendingCard) required = { key: `card-${state.current}-${state.turn}-${state.pendingCard.deck}`, open: () => this.openCardModal() };
      else if (state.phase === 'awaitingPurchase' && state.pending) required = { key: `purchase-${state.current}-${state.pending.propertyId}`, open: () => this.openPurchaseModal() };
      else if (state.phase === 'awaitingJail') required = { key: `jail-${state.current}-${state.turn}${state.context.jailTurnOver ? '-over' : ''}`, open: () => this.openJailModal() };
    }
    if (state.phase === 'awaitingAuction' && state.auction && this.game.player(state.auction.turn).isHuman) {
      required = { key: `auction-${state.auction.propertyId}-${state.auction.turn}-${state.auction.currentBid}-${state.auction.highestBidder}`, open: () => this.openAuctionModal() };
    }
    if (state.phase === 'awaitingTrade' && state.pendingTrade && this.game.player(state.pendingTrade.partnerId).isHuman) {
      required = { key: `trade-${state.pendingTrade.id}`, open: () => this.openTradeResponseModal(state.pendingTrade) };
    }
    if (required) {
      // A hint is informational and may temporarily cover a required decision;
      // closing it re-renders and restores that decision.
      if (this.modalType === 'custom' && this.modalKey === 'custom-hint') return;
      if (this.modalKey !== required.key || this.modalType !== 'required') required.open();
    } else if (this.modalType === 'required' || (!this.isHumanDecision() && this.modalType === 'custom')) {
      this.closeModal();
    }
  }

  openModal(html, key, type = 'custom') {
    this.elements.modal.innerHTML = html;
    this.elements.modalBackdrop.hidden = false;
    this.modalKey = key;
    this.modalType = type;
  }

  closeModal() {
    this.elements.modalBackdrop.hidden = true;
    this.elements.modal.innerHTML = '';
    this.modalType = null;
    this.modalKey = '';
  }

  modalHeader(title, closable = false) {
    return `<h2 id="modal-title">${esc(title)}</h2>${closable ? '<button class="modal-close" data-modal-action="close" aria-label="Закрыть">×</button>' : ''}`;
  }

  openPurchaseModal(extra = '') {
    const state = this.game.state;
    if (state.phase !== 'awaitingPurchase' || !state.pending) return;
    const cell = PROPERTY_BY_ID[state.pending.propertyId];
    const player = this.game.currentPlayer;
    const property = this.game.propertyState(cell.id);
    const html = `${this.modalHeader(`Покупка: ${cell.name}`)}
      <p>${esc(player.name)}, вы попали на свободный объект. ${this.auctionEnabled() ? 'Если выберете «Пас», банк немедленно проведёт аукцион со стартовой ставкой 1 000 ₽.' : 'Аукцион в этой партии отключён: при отказе объект просто останется в банке.'}</p>
      <div class="detail-grid"><div><small>Цена</small><strong>${money(cell.price)}</strong></div><div><small>Ваш баланс после покупки</small><strong>${money(player.balance - cell.price)}</strong></div><div><small>Базовая рента</small><strong>${cell.type === 'property' ? money(cell.rents[0]) : cell.type === 'railroad' ? `от ${money(25)}` : '4× / 10× бросок'}</strong></div><div><small>Вес группы AI</small><strong>${GROUP_WEIGHTS[cell.group]}</strong></div></div>
      <p>Текущий владелец: банк. ${property.mortgaged ? 'Объект в залоге.' : ''}</p>
      ${extra}
      <div class="modal-actions">${this.hintButton()}<button class="button button-danger" data-modal-action="decline" data-property-id="${cell.id}">${this.auctionEnabled() ? 'Пас · аукцион' : 'Пас · оставить в банке'}</button><button class="button button-primary" data-modal-action="buy" data-property-id="${cell.id}" ${player.balance < cell.price ? 'disabled' : ''}>Купить за ${money(cell.price)}</button></div>`;
    this.openModal(html, `purchase-${player.id}-${cell.id}`, 'required');
  }

  openJailModal(extra = '') {
    const state = this.game.state;
    if (state.phase !== 'awaitingJail') return;
    const player = this.game.currentPlayer;
    const manual = this.isManual();
    const skipped = player.jailTurns;
    const left = 3 - skipped;
    const isLast = left <= 1;
    if (state.context.jailTurnOver) {
      // Дубль не выпал: ход в тюрьме уже потрачен, остаётся только передать кубики.
      const html = `${this.modalHeader('Вы в тюрьме')}
        <p><strong>${esc(player.name)}</strong>, дубль не выпал — ход в тюрьме потрачен. Пропущено ходов: <strong>${skipped}/3</strong>.${isLast ? ' Следующий пропуск освободит вас бесплатно.' : ` До бесплатного выхода осталось пропусков: <strong>${left}</strong>.`}</p>
        <div class="detail-grid"><div><small>Наличные</small><strong>${money(player.balance)}</strong></div><div><small>Залог</small><strong>${money(50)}</strong></div><div><small>Пропущено</small><strong>${skipped}/3</strong></div><div><small>Статус</small><strong>в тюрьме</strong></div></div>
        <p class="field-hint">На следующем своём ходу вы снова выберете: пропустить ход или внести залог ${money(50)}.</p>
        ${extra}
        <div class="modal-actions">
          ${this.hintButton()}
          <button class="button button-primary" data-modal-action="jail-end">Завершить ход</button>
        </div>`;
      this.openModal(html, `jail-${player.id}-${state.turn}-over`, 'required');
      return;
    }
    const passLabel = isLast
      ? 'Пропустить ход — и вы свободны (3/3)'
      : `Пропустить ход (${skipped + 1}/3)`;
    const html = `${this.modalHeader('Вы в тюрьме')}
      <p><strong>${esc(player.name)}</strong>, вы в тюрьме. Пропущено ходов: <strong>${skipped}/3</strong>.${isLast ? ' Этот пропуск — третий, после него вы выходите из тюрьмы бесплатно и двигаетесь на сумму последнего броска.' : ` До бесплатного выхода осталось пропусков: <strong>${left}</strong>.`}</p>
      <div class="detail-grid"><div><small>Наличные</small><strong>${money(player.balance)}</strong></div><div><small>Залог</small><strong>${money(50)}</strong></div><div><small>Карточки выхода</small><strong>${player.jailCards.length}</strong></div><div><small>Пропущено</small><strong>${skipped}/3</strong></div></div>
      <p class="field-hint">Домашнее правило: каждый ход в тюрьме — либо пропустить ход, либо внести залог ${money(50)} и сразу бросить кубики. После трёх пропусков выход бесплатный.</p>
      ${extra}
      <div class="modal-actions">
        ${this.hintButton()}
        <button class="button" data-modal-action="jail-pass">${passLabel}</button>
        <button class="button button-primary" data-modal-action="jail-pay" ${player.balance < 50 ? 'disabled' : ''}>Внести залог ${money(50)}</button>
        <button class="button" data-modal-action="jail-roll">${manual ? 'Выйти дублем (бросок)' : 'Попытаться дубль'}</button>
        <button class="button" data-modal-action="jail-card" ${!player.jailCards.length ? 'disabled' : ''}>Использовать карточку</button>
      </div>`;
    this.openModal(html, `jail-${player.id}-${state.turn}`, 'required');
  }

  openAuctionModal(extra = '') {
    const state = this.game.state;
    const auction = state.auction;
    if (state.phase !== 'awaitingAuction' || !auction || !this.game.player(auction.turn).isHuman) return;
    const bidder = this.game.player(auction.turn);
    const cell = PROPERTY_BY_ID[auction.propertyId];
    const minimum = this.game.auctionMinimumBid();
    const html = `${this.modalHeader(`Аукцион: ${cell.name}`)}
      <p>${esc(bidder.name)}, ваша очередь. Участвуют все активные игроки, включая отказавшегося от покупки.</p>
      <div class="auction-current">Текущая ставка<strong>${money(auction.currentBid)}</strong><small>${auction.highestBidder === null ? 'ставок пока нет' : `лидер: ${esc(this.game.player(auction.highestBidder).name)}`}</small></div>
      <form id="auction-form"><label for="auction-amount">Ваша ставка (минимум ${money(minimum)})</label><input id="auction-amount" name="amount" type="number" min="${minimum}" max="${bidder.balance}" step="1" value="${minimum}" required>${extra}<div class="modal-actions">${this.hintButton()}<button class="button" type="button" data-modal-action="auction-pass">Пас</button><button class="button button-primary" type="submit">Сделать ставку</button></div></form>`;
    this.openModal(html, `auction-${cell.id}-${bidder.id}-${auction.currentBid}-${auction.highestBidder}`, 'required');
  }

  openTradeResponseModal(offer, extra = '') {
    const initiator = this.game.player(offer.initiatorId);
    const partner = this.game.player(offer.partnerId);
    const html = `${this.modalHeader('Предложение обмена')}
      <p><strong>${esc(initiator.name)}</strong> предлагает обмен <strong>${esc(partner.name)}</strong>.</p>
      <div class="trade-columns"><div class="trade-column"><h3>${esc(initiator.name)} отдаёт</h3><p>${esc(this.describeTradeSide(offer.initiatorGives))}</p></div><div class="trade-column"><h3>${esc(partner.name)} отдаёт</h3><p>${esc(this.describeTradeSide(offer.partnerGives))}</p></div></div>
      <p>Это предложение ${this.game.state.tradeOffersThisTurn}/${MAX_TRADE_OFFERS_PER_TURN} за текущий ход.</p>
      ${extra}
      <div class="modal-actions">${this.hintButton()}<button class="button button-danger" data-modal-action="trade-reject">Отклонить</button><button class="button button-primary" data-modal-action="trade-accept">Принять обмен</button></div>`;
    this.openModal(html, `trade-${offer.id}`, 'required');
  }

  describeTradeSide(side) {
    const parts = [];
    if (side.cash) parts.push(money(side.cash));
    for (const id of side.properties || []) parts.push(PROPERTY_BY_ID[id]?.name || `объект ${id}`);
    for (const id of side.cards || []) parts.push(`карточка ${id}`);
    return parts.length ? parts.join(', ') : 'ничего';
  }

  openBuildModal() {
    if (!this.game || !this.game.currentPlayer.isHuman) return;
    const player = this.game.currentPlayer;
    const rows = this.game.ownedProperties(player.id).filter((property) => PROPERTY_BY_ID[property.id].type === 'property').map((property) => {
      const cell = PROPERTY_BY_ID[property.id];
      const build = this.game.buildValidation(player.id, property.id);
      const sell = this.game.sellValidation(player.id, property.id);
      return `<div class="property-row"><div class="property-title">${esc(cell.name)}<small>${this.game.buildingLevel(property)} / 5 · ${build.ok ? 'можно строить' : esc(build.reason)}</small></div><button class="button button-small" data-modal-action="sell" data-property-id="${property.id}" ${!sell.ok ? 'disabled' : ''}>Продать постройку</button><button class="button button-small button-primary" data-modal-action="build" data-property-id="${property.id}" ${!build.ok ? 'disabled' : ''}>${property.houses === 4 && !property.hotel ? 'Построить отель' : 'Построить дом'}</button></div>`;
    }).join('') || '<p>У вас пока нет цветных участков.</p>';
    const html = `${this.modalHeader('Дома и отели', true)}<p>Банк: ${this.game.state.bank.houses} домов, ${this.game.state.bank.hotels} отелей. Строительство и продажа строго равномерны внутри группы; нужна монополия и незаложенные участки группы.</p><div class="property-list">${rows}</div><div class="modal-actions"><button class="button" data-modal-action="close">Закрыть</button></div>`;
    this.openModal(html, 'custom-build', 'custom');
  }

  openMortgageModal() {
    if (!this.game || !this.game.currentPlayer.isHuman) return;
    const player = this.game.currentPlayer;
    const rows = this.game.ownedProperties(player.id).map((property) => {
      const cell = PROPERTY_BY_ID[property.id];
      const mortgage = this.game.mortgageValidation(player.id, property.id);
      const unmortgage = this.game.unmortgageValidation(player.id, property.id);
      const action = property.mortgaged
        ? `<button class="button button-small button-primary" data-modal-action="unmortgage" data-property-id="${property.id}" ${!unmortgage.ok ? 'disabled' : ''}>Снять залог · ${money(unmortgage.amount || Math.ceil(cell.price * .55))}</button>`
        : `<button class="button button-small" data-modal-action="mortgage" data-property-id="${property.id}" ${!mortgage.ok ? 'disabled' : ''}>Залог · +${money(cell.price / 2)}</button>`;
      return `<div class="property-row"><div class="property-title">${esc(cell.name)}<small>${property.mortgaged ? 'в залоге' : 'свободен'} · ${this.game.buildingLevel(property)} постройки</small></div>${action}</div>`;
    }).join('') || '<p>У вас пока нет активов.</p>';
    const html = `${this.modalHeader('Залог имущества', true)}<p>Залог даёт половину номинала. Снятие стоит половину номинала плюс 10% процентов. С постройками заложить объект нельзя.</p><div class="property-list">${rows}</div><div class="modal-actions"><button class="button" data-modal-action="close">Закрыть</button></div>`;
    this.openModal(html, 'custom-mortgage', 'custom');
  }

  openTradeModal(partnerId = null) {
    if (!this.game || !this.game.currentPlayer.isHuman || this.game.state.phase !== 'awaitingActions') return;
    const player = this.game.currentPlayer;
    const partners = this.game.activePlayers().filter((candidate) => candidate.id !== player.id);
    if (!partners.length) return;
    const partner = partners.find((candidate) => candidate.id === partnerId) || partners[0];
    const propertyChecks = (owner, prefix) => this.game.ownedProperties(owner.id).map((property) => {
      const cell = PROPERTY_BY_ID[property.id];
      const disabled = cell.type === 'property' && GROUP_PROPERTIES[cell.group].some((id) => this.game.buildingLevel(this.game.propertyState(id)) > 0);
      return `<label><input type="checkbox" name="${prefix}-properties" value="${property.id}" ${disabled ? 'disabled' : ''}>${esc(cell.name)} ${property.mortgaged ? '(залог)' : ''}</label>`;
    }).join('') || '<p>Нет объектов</p>';
    const cardChecks = (owner, prefix) => owner.jailCards.map((card) => `<label><input type="checkbox" name="${prefix}-cards" value="${esc(card.id)}">Выход из тюрьмы · ${esc(card.deck)}</label>`).join('');
    const html = `${this.modalHeader('Торговля с ботом', true)}<form id="trade-form"><input type="hidden" name="partnerId" value="${partner.id}"><label for="trade-partner">Партнёр</label><select id="trade-partner" name="partnerSelect">${partners.map((candidate) => `<option value="${candidate.id}" ${candidate.id === partner.id ? 'selected' : ''}>${esc(candidate.name)}</option>`).join('')}</select><p>${this.isManual() ? 'Партнёр увидит предложение и сможет принять или отклонить его.' : 'Предложение будет оценено ИИ партнёра.'} Постройки в цветовой группе должны быть проданы перед обменом.</p><div class="trade-columns"><div class="trade-column"><h3>Вы отдаёте</h3>${propertyChecks(player, 'initiator')}<label>Наличные<input name="initiator-cash" type="number" min="0" max="${player.balance}" value="0"></label>${cardChecks(player, 'initiator')}</div><div class="trade-column"><h3>${esc(partner.name)} отдаёт</h3>${propertyChecks(partner, 'partner')}<label>Наличные<input name="partner-cash" type="number" min="0" max="${partner.balance}" value="0"></label>${cardChecks(partner, 'partner')}</div></div><div class="modal-actions"><button class="button" type="button" data-modal-action="close">Отмена</button><button class="button button-primary" type="submit">Предложить обмен</button></div></form>`;
    this.openModal(html, `custom-trade-${partner.id}`, 'custom');
  }

  openHint() {
    if (!this.game || !this.game.currentPlayer.isHuman) return;
    const hint = this.ai.getHint(this.game.currentPlayer.id);
    const body = `<div class="hint-box">${esc(hint)}</div><p>Подсказка использует текущее состояние игры, стационарные вероятности и Expected Value. Это рекомендации, а не гарантия результата.</p>`;
    // If a mandatory decision is on the table, show the hint inside that window
    // instead of covering it with a separate modal.
    const requiredOpener = this.requiredModalOpener();
    if (requiredOpener) {
      requiredOpener(body);
      return;
    }
    const html = `${this.modalHeader('Подсказка OptimalAI', true)}${body}<div class="modal-actions"><button class="button button-primary" data-modal-action="close">Понятно</button></div>`;
    this.openModal(html, 'custom-hint', 'custom');
  }

  /** Возвращает функцию, открывающую текущее обязательное окно с дополнительным блоком. */
  requiredModalOpener() {
    const state = this.game?.state;
    if (!state || state.gameOver) return null;
    if (state.phase === 'awaitingCard' && state.pendingCard) return (extra = '') => this.openCardModal(extra);
    if (state.phase === 'awaitingPurchase' && state.pending) return (extra = '') => this.openPurchaseModal(extra);
    if (state.phase === 'awaitingJail') return (extra = '') => this.openJailModal(extra);
    if (state.phase === 'awaitingAuction' && state.auction && this.game.player(state.auction.turn).isHuman) {
      return (extra = '') => this.openAuctionModal(extra);
    }
    if (state.phase === 'awaitingTrade' && state.pendingTrade && this.game.player(state.pendingTrade.partnerId).isHuman) {
      return (extra = '') => this.openTradeResponseModal(state.pendingTrade, extra);
    }
    return null;
  }

  openCardModal(extra = '') {
    const state = this.game.state;
    if (state.phase !== 'awaitingCard' || !state.pendingCard) return;
    const deckName = state.pendingCard.deck;
    const deckLabel = deckName === 'chance' ? 'Шанс' : 'Общественная казна';
    const player = this.game.currentPlayer;
    const position = this.game.currentPlayer.position;
    this.dieValues = this.dieValues || [state.dice[0], state.dice[1]];
    const diceTotal = state.dice[0] + state.dice[1];
    const html = `${this.modalHeader(`Карта: ${deckLabel}`)}
      <p>${esc(player.name)}, вы на клетке «${esc(BOARD[state.pendingCard.cellId]?.name || deckLabel)}». Внесите карту, которую реально вытянули из колоды — эффект применится автоматически.</p>
      <div class="card-options">${this.cardButtons(deckName)}</div>
      <p class="field-hint">Сумма кубиков для расчётов: ${diceTotal} · ваша клетка: ${position}. Если эффект перемещает фишку, симулятор сам откроет следующее обязательное решение.</p>
      ${extra}
      <div class="modal-actions">${this.hintButton()}</div>`;
    this.openModal(html, `card-${player.id}-${state.turn}-${deckName}`, 'required');
    this.elements.modal.querySelectorAll('[data-card-id]').forEach((button) => {
      button.addEventListener('click', () => this.submitCard(button.dataset.cardId));
    });
  }

  submitCard(cardId) {
    try {
      this.game.cardAction({ id: cardId });
      this.afterHumanAction();
    } catch (error) {
      this.toast(error.message);
    }
  }

  openPropertyDetails(id) {
    if (!this.game) return;
    const cell = this.cellSafe(id);
    if (!cell) return;
    const property = cell.price ? this.game.propertyState(id) : null;
    const owner = property?.owner !== null && property?.owner !== undefined ? this.game.player(property.owner) : null;
    const rentRows = cell.rents?.length ? cell.rents.map((rent, index) => `<div><small>${index === 0 ? 'База' : index === 5 ? 'Отель' : `${index} дом(а)`}</small><strong>${cell.type === 'utility' ? '4× / 10×' : money(rent)}</strong></div>`).join('') : '';
    const html = `${this.modalHeader(cell.name, true)}<p>${cell.type === 'property' ? `Цветовая группа: ${GROUPS[cell.group].name}. Вес ИИ: ${GROUP_WEIGHTS[cell.group]}.` : 'Специальная клетка классической доски.'}</p>${property ? `<div class="detail-grid"><div><small>Владелец</small><strong>${owner ? esc(owner.name) : 'Банк'}</strong></div><div><small>Статус</small><strong>${property.mortgaged ? 'В залоге' : 'Свободен от залога'}</strong></div><div><small>Постройки</small><strong>${this.game.buildingLevel(property)} / 5</strong></div><div><small>Номинал</small><strong>${money(cell.price)}</strong></div></div><div class="detail-grid">${rentRows}</div>` : ''}<div class="modal-actions"><button class="button button-primary" data-modal-action="close">Закрыть</button></div>`;
    this.openModal(html, `custom-cell-${id}`, 'custom');
  }

  cellSafe(id) { return BOARD[id]; }

  handleModalClick(event) {
    const button = event.target.closest('[data-modal-action]');
    if (!button || !this.game) return;
    const action = button.dataset.modalAction;
    const propertyId = Number(button.dataset.propertyId);
    try {
      if (action === 'close') {
        this.closeModal();
        this.render();
        return;
      } else if (action === 'buy') this.game.buyProperty(this.game.currentPlayer.id, propertyId);
      else if (action === 'decline') this.game.declinePurchase(this.game.currentPlayer.id, propertyId);
      else if (action === 'jail-end') this.game.jailAction('end');
      else if (action === 'jail-roll' || action === 'jail-card' || action === 'jail-pay' || action === 'jail-pass') this.game.jailAction(action.replace('jail-', ''));
      else if (action === 'auction-pass') this.game.auctionPass(this.game.state.auction.turn);
      else if (action === 'trade-accept' || action === 'trade-reject') this.game.respondTrade(action === 'trade-accept', this.game.state.pendingTrade.partnerId);
      else if (action === 'build') this.game.buildHouse(this.game.currentPlayer.id, propertyId);
      else if (action === 'sell') this.game.sellBuilding(this.game.currentPlayer.id, propertyId);
      else if (action === 'mortgage') this.game.mortgageProperty(this.game.currentPlayer.id, propertyId);
      else if (action === 'unmortgage') this.game.unmortgageProperty(this.game.currentPlayer.id, propertyId);
      else if (action === 'new-game') this.showLobby();
      else return;
      this.afterHumanAction();
      if (this.modalType === 'custom' && ['build', 'sell'].includes(action)) this.openBuildModal();
      if (this.modalType === 'custom' && ['mortgage', 'unmortgage'].includes(action)) this.openMortgageModal();
    } catch (error) {
      this.toast(error.message);
    }
  }

  handleModalSubmit(event) {
    event.preventDefault();
    if (!this.game) return;
    try {
      if (event.target.id === 'auction-form') {
        const amount = Number(new FormData(event.target).get('amount'));
        this.game.auctionBid(this.game.state.auction.turn, amount);
        this.afterHumanAction();
      } else if (event.target.id === 'trade-form') {
        const form = event.target;
        const data = new FormData(form);
        const partnerId = Number(data.get('partnerSelect') || data.get('partnerId'));
        const side = (prefix) => ({
          properties: [...form.querySelectorAll(`input[name="${prefix}-properties"]:checked`)].map((input) => Number(input.value)),
          cash: Number(data.get(`${prefix}-cash`) || 0),
          cards: [...form.querySelectorAll(`input[name="${prefix}-cards"]:checked`)].map((input) => input.value),
        });
        const trade = {
          initiatorId: this.game.currentPlayer.id,
          partnerId,
          initiatorGives: side('initiator'),
          partnerGives: side('partner'),
        };
        this.game.createTradeOffer(trade);
        this.closeModal();
        this.afterHumanAction();
      }
    } catch (error) {
      this.toast(error.message);
    }
  }

  toast(message) {
    clearTimeout(this.toastTimer);
    this.elements.toast.textContent = message;
    this.elements.toast.hidden = false;
    this.toastTimer = setTimeout(() => { this.elements.toast.hidden = true; }, 3500);
  }
}
