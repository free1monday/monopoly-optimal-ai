/**
 * Classic US Monopoly board and card data.
 * Property rents are indexed as: base, 1 house, 2 houses, 3 houses, 4 houses, hotel.
 * The card decks use the classic 2008 US 16-card lists.
 */

export const PLAYER_COLORS = [
  { name: 'Вы', color: '#ef4444', dark: '#991b1b' },
  { name: 'Бот 1', color: '#3b82f6', dark: '#1e40af' },
  { name: 'Бот 2', color: '#10b981', dark: '#065f46' },
  { name: 'Бот 3', color: '#f59e0b', dark: '#92400e' },
  { name: 'Бот 4', color: '#a855f7', dark: '#6b21a8' },
  { name: 'Бот 5', color: '#06b6d4', dark: '#155e75' },
];

export const GROUPS = {
  brown: { name: 'Коричневые', color: '#7c4a2d' },
  lightblue: { name: 'Голубые', color: '#67e8f9' },
  pink: { name: 'Малиновые', color: '#f472b6' },
  orange: { name: 'Оранжевые', color: '#fb923c' },
  red: { name: 'Красные', color: '#ef4444' },
  yellow: { name: 'Жёлтые', color: '#facc15' },
  green: { name: 'Зелёные', color: '#22c55e' },
  darkblue: { name: 'Тёмно-синие', color: '#1e40af' },
  railroad: { name: 'Железные дороги', color: '#334155' },
  utility: { name: 'Коммунальные', color: '#94a3b8' },
};

// Weights are the priorities requested for the decision engine, not a claim
// that a finite heuristic can solve the full stochastic game exactly.
export const GROUP_WEIGHTS = {
  orange: 10.0,
  red: 9.0,
  lightblue: 8.0,
  railroad: 7.5,
  pink: 7.0,
  yellow: 6.5,
  green: 4.0,
  darkblue: 3.5,
  brown: 3.0,
  utility: 1.5,
};

const property = (id, name, short, group, price, houseCost, rents) => ({
  id, type: 'property', name, short, group, price, houseCost, rents,
});
const railroad = (id, name, short) => ({
  id, type: 'railroad', name, short, group: 'railroad', price: 200,
  baseRent: 25, rents: [25, 50, 100, 200],
});
const utility = (id, name, short) => ({
  id, type: 'utility', name, short, group: 'utility', price: 150,
  baseRent: 0, rents: [0],
});

export const BOARD = [
  { id: 0, type: 'go', name: 'GO', short: 'GO' },
  property(1, 'Средиземноморский', 'Средиземн.', 'brown', 60, 50, [2, 10, 30, 90, 250, 250]),
  { id: 2, type: 'community', name: 'Общественная казна', short: 'Казна' },
  property(3, 'Балтийский', 'Балтийский', 'brown', 60, 50, [4, 20, 60, 180, 320, 450]),
  { id: 4, type: 'tax', name: 'Подоходный налог', short: 'Налог', amount: 200 },
  railroad(5, 'Reading Railroad', 'Reading'),
  property(6, 'Восточный', 'Восточный', 'lightblue', 100, 50, [6, 30, 90, 270, 400, 550]),
  { id: 7, type: 'chance', name: 'Шанс', short: 'Шанс' },
  property(8, 'Вермонт', 'Вермонт', 'lightblue', 100, 50, [6, 30, 90, 270, 400, 550]),
  property(9, 'Коннектикут', 'Коннектикут', 'lightblue', 120, 50, [8, 40, 100, 300, 450, 600]),
  { id: 10, type: 'jail', name: 'Тюрьма / Гость', short: 'Тюрьма' },
  property(11, 'Сент-Чарльз', 'Сент-Чарльз', 'pink', 140, 100, [10, 50, 150, 450, 625, 750]),
  utility(12, 'Electric Company', 'Electric'),
  property(13, 'States Avenue', 'States', 'pink', 140, 100, [10, 50, 150, 450, 625, 750]),
  property(14, 'Вирджиния', 'Вирджиния', 'pink', 160, 100, [12, 60, 180, 500, 700, 900]),
  railroad(15, 'Pennsylvania Railroad', 'Penn. RR'),
  property(16, 'Сент-Джеймс', 'Сент-Джеймс', 'orange', 180, 100, [14, 100, 200, 550, 750, 950]),
  { id: 17, type: 'community', name: 'Общественная казна', short: 'Казна' },
  property(18, 'Теннесси', 'Теннесси', 'orange', 180, 100, [14, 100, 200, 550, 750, 950]),
  property(19, 'Нью-Йорк', 'Нью-Йорк', 'orange', 200, 100, [16, 100, 200, 550, 750, 950]),
  { id: 20, type: 'freeParking', name: 'Бесплатная парковка', short: 'Парковка' },
  property(21, 'Кентукки', 'Кентукки', 'red', 220, 100, [18, 100, 300, 750, 750, 950]),
  { id: 22, type: 'chance', name: 'Шанс', short: 'Шанс' },
  property(23, 'Индиана', 'Индиана', 'red', 220, 100, [18, 100, 300, 750, 750, 950]),
  property(24, 'Иллинойс', 'Иллинойс', 'red', 240, 100, [20, 100, 300, 750, 750, 950]),
  railroad(25, 'B&O Railroad', 'B&O'),
  property(26, 'Атлантик', 'Атлантик', 'yellow', 260, 100, [18, 100, 300, 750, 750, 950]),
  property(27, 'Вентнор', 'Вентнор', 'yellow', 260, 100, [18, 100, 300, 750, 750, 950]),
  utility(28, 'Water Works', 'Water'),
  property(29, 'Марвин Гарденс', 'Марвин', 'yellow', 280, 100, [20, 100, 300, 750, 750, 950]),
  { id: 30, type: 'goToJail', name: 'Перейти в тюрьму', short: 'В тюрьму' },
  property(31, 'Тихоокеанский', 'Тихоокеан.', 'green', 300, 200, [19, 100, 200, 600, 800, 1000]),
  property(32, 'Северная Каролина', 'С. Каролина', 'green', 300, 200, [19, 100, 200, 600, 800, 1000]),
  { id: 33, type: 'community', name: 'Общественная казна', short: 'Казна' },
  property(34, 'Пенсильвания', 'Пенсильвания', 'green', 320, 200, [20, 100, 200, 600, 800, 1000]),
  railroad(35, 'Short Line', 'Short Line'),
  { id: 36, type: 'chance', name: 'Шанс', short: 'Шанс' },
  property(37, 'Park Place', 'Park Place', 'darkblue', 350, 100, [35, 100, 200, 600, 900, 1100]),
  { id: 38, type: 'tax', name: 'Сверхналог', short: 'Налог', amount: 100 },
  property(39, 'Boardwalk', 'Boardwalk', 'darkblue', 400, 200, [50, 200, 400, 1000, 1200, 1200]),
];

export const PROPERTY_BY_ID = Object.fromEntries(BOARD.filter((cell) => cell.price).map((cell) => [cell.id, cell]));
export const GROUP_PROPERTIES = Object.fromEntries(
  Object.keys(GROUPS).map((group) => [group, BOARD.filter((cell) => cell.group === group).map((cell) => cell.id)]),
);

const chance = (id, text, effect) => ({ id: `chance-${id}`, deck: 'chance', text, effect });
const community = (id, text, effect) => ({ id: `community-${id}`, deck: 'community', text, effect });

export const CHANCE_CARDS = [
  chance(1, 'Advance to Boardwalk. Переместиться на Boardwalk.', { type: 'move', target: 39 }),
  chance(2, 'Advance to Go. Collect $200. Переместиться на GO и получить $200.', { type: 'move', target: 0 }),
  chance(3, 'Advance to Illinois Ave. If you pass Go, collect $200.', { type: 'move', target: 24 }),
  chance(4, 'Advance to St. Charles Place. If you pass Go, collect $200.', { type: 'move', target: 11 }),
  chance(5, 'Advance to the nearest Railroad. If owned, pay twice the rent.', { type: 'nearest', kind: 'railroad', rentMultiplier: 2 }),
  chance(6, 'Advance to the nearest Railroad. If owned, pay twice the rent.', { type: 'nearest', kind: 'railroad', rentMultiplier: 2 }),
  chance(7, 'Advance to the nearest Utility. If owned, pay 10× the new dice total.', { type: 'nearest', kind: 'utility', rentMultiplier: 10 }),
  chance(8, 'Bank pays you a dividend of $50.', { type: 'bank', amount: 50 }),
  chance(9, 'Get Out of Jail Free. Сохранить карточку.', { type: 'jailCard', deck: 'chance' }),
  chance(10, 'Go Back 3 Spaces. Отойти на 3 клетки назад.', { type: 'back', steps: 3 }),
  chance(11, 'Go to Jail. Go directly to jail. Do not pass Go.', { type: 'jail' }),
  chance(12, 'Make general repairs: $25 per house, $100 per hotel.', { type: 'repairs', house: 25, hotel: 100 }),
  chance(13, 'Speeding fine $15. Заплатить штраф $15.', { type: 'bank', amount: -15 }),
  chance(14, 'Take a trip to Reading Railroad. Если проходите GO, получить $200.', { type: 'move', target: 5 }),
  chance(15, 'Pay each player $50. Заплатить каждому сопернику $50.', { type: 'payEach', amount: 50 }),
  chance(16, 'Your building loan matures. Collect $150.', { type: 'bank', amount: 150 }),
];

export const COMMUNITY_CHEST_CARDS = [
  community(1, 'Advance to Go. Collect $200.', { type: 'move', target: 0 }),
  community(2, 'Bank error in your favor. Collect $200.', { type: 'bank', amount: 200 }),
  community(3, "Doctor's fee. Pay $50.", { type: 'bank', amount: -50 }),
  community(4, 'From sale of stock you get $50.', { type: 'bank', amount: 50 }),
  community(5, 'Get Out of Jail Free. Сохранить карточку.', { type: 'jailCard', deck: 'community' }),
  community(6, 'Go to Jail. Go directly to jail. Do not pass Go.', { type: 'jail' }),
  community(7, 'Holiday fund matures. Receive $100.', { type: 'bank', amount: 100 }),
  community(8, 'Income tax refund. Collect $20.', { type: 'bank', amount: 20 }),
  community(9, 'It is your birthday. Collect $10 from every player.', { type: 'collectEach', amount: 10 }),
  community(10, 'Life insurance matures. Collect $100.', { type: 'bank', amount: 100 }),
  community(11, 'Pay hospital fees of $100.', { type: 'bank', amount: -100 }),
  community(12, 'Pay school fees of $50.', { type: 'bank', amount: -50 }),
  community(13, 'Receive $25 consultancy fee.', { type: 'bank', amount: 25 }),
  community(14, 'Street repairs: $40 per house, $115 per hotel.', { type: 'repairs', house: 40, hotel: 115 }),
  community(15, 'You won second prize in a beauty contest. Collect $10.', { type: 'bank', amount: 10 }),
  community(16, 'You inherit $100.', { type: 'bank', amount: 100 }),
];

export const DICE_PROBABILITIES = [1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1].map((n) => n / 36);

export const money = (value) => `$${Math.round(value).toLocaleString('en-US')}`;
