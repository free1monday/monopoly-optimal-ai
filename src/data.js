/**
 * Русская классическая «Монополия» (издание с московскими улицами).
 * Экономика клеток совпадает с классической доской: цены и ренты заданы
 * в тысячах рублей, поэтому 60 = 60 000 ₽, 400 = 400 000 ₽.
 * Ренты индексируются как: база, 1 дом, 2 дома, 3 дома, 4 дома, отель.
 * В колодах «Шанс» и «Общественная казна» — классические наборы по 16 карт.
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
  { id: 0, type: 'go', name: 'Вперёд', short: 'Вперёд' },
  property(1, 'Житная улица', 'Житная', 'brown', 60, 50, [2, 10, 30, 90, 250, 250]),
  { id: 2, type: 'community', name: 'Общественная казна', short: 'Казна' },
  property(3, 'Нагатинская улица', 'Нагатинская', 'brown', 60, 50, [4, 20, 60, 180, 320, 450]),
  { id: 4, type: 'tax', name: 'Подоходный налог', short: 'Налог', amount: 200 },
  railroad(5, 'Рижская железная дорога', 'Рижский вокз.'),
  property(6, 'Варшавское шоссе', 'Варшавское ш.', 'lightblue', 100, 50, [6, 30, 90, 270, 400, 550]),
  { id: 7, type: 'chance', name: 'Шанс', short: 'Шанс' },
  property(8, 'Улица Огарёва', 'Огарёва', 'lightblue', 100, 50, [6, 30, 90, 270, 400, 550]),
  property(9, 'Первая Парковая улица', '1-я Парковая', 'lightblue', 120, 50, [8, 40, 100, 300, 450, 600]),
  { id: 10, type: 'jail', name: 'Тюрьма / Гости', short: 'Тюрьма' },
  property(11, 'Улица Полянка', 'Полянка', 'pink', 140, 100, [10, 50, 150, 450, 625, 750]),
  utility(12, 'Электростанция', 'Электрост.'),
  property(13, 'Улица Сретенка', 'Сретенка', 'pink', 140, 100, [10, 50, 150, 450, 625, 750]),
  property(14, 'Ростовская набережная', 'Ростовская наб.', 'pink', 160, 100, [12, 60, 180, 500, 700, 900]),
  railroad(15, 'Курский вокзал', 'Курский вокз.'),
  property(16, 'Рязанский проспект', 'Рязанский пр.', 'orange', 180, 100, [14, 100, 200, 550, 750, 950]),
  { id: 17, type: 'community', name: 'Общественная казна', short: 'Казна' },
  property(18, 'Улица Вавилова', 'Вавилова', 'orange', 180, 100, [14, 100, 200, 550, 750, 950]),
  property(19, 'Рублёвское шоссе', 'Рублёвское ш.', 'orange', 200, 100, [16, 100, 200, 550, 750, 950]),
  { id: 20, type: 'freeParking', name: 'Бесплатная стоянка', short: 'Стоянка' },
  property(21, 'Улица Тверская', 'Тверская', 'red', 220, 100, [18, 100, 300, 750, 750, 950]),
  { id: 22, type: 'chance', name: 'Шанс', short: 'Шанс' },
  property(23, 'Пушкинская улица', 'Пушкинская', 'red', 220, 100, [18, 100, 300, 750, 750, 950]),
  property(24, 'Площадь Маяковского', 'пл. Маяковского', 'red', 240, 100, [20, 100, 300, 750, 750, 950]),
  railroad(25, 'Казанский вокзал', 'Казанский вокз.'),
  property(26, 'Улица Грузинский Вал', 'Грузинский Вал', 'yellow', 260, 100, [18, 100, 300, 750, 750, 950]),
  property(27, 'Новинский бульвар', 'Новинский б-р', 'yellow', 260, 100, [18, 100, 300, 750, 750, 950]),
  utility(28, 'Водопровод', 'Водопровод'),
  property(29, 'Смоленская площадь', 'Смоленская пл.', 'yellow', 280, 100, [20, 100, 300, 750, 750, 950]),
  { id: 30, type: 'goToJail', name: 'Отправляйтесь в тюрьму', short: 'В тюрьму' },
  property(31, 'Улица Щусева', 'Щусева', 'green', 300, 200, [19, 100, 200, 600, 800, 1000]),
  property(32, 'Гоголевский бульвар', 'Гоголевский б-р', 'green', 300, 200, [19, 100, 200, 600, 800, 1000]),
  { id: 33, type: 'community', name: 'Общественная казна', short: 'Казна' },
  property(34, 'Кутузовский проспект', 'Кутузовский пр.', 'green', 320, 200, [20, 100, 200, 600, 800, 1000]),
  railroad(35, 'Ленинградский вокзал', 'Ленингр. вокз.'),
  { id: 36, type: 'chance', name: 'Шанс', short: 'Шанс' },
  property(37, 'Улица Малая Бронная', 'М. Бронная', 'darkblue', 350, 100, [35, 100, 200, 600, 900, 1100]),
  { id: 38, type: 'tax', name: 'Сверхналог', short: 'Сверхналог', amount: 100 },
  property(39, 'Улица Арбат', 'Арбат', 'darkblue', 400, 200, [50, 200, 400, 1000, 1200, 1200]),
];

export const PROPERTY_BY_ID = Object.fromEntries(BOARD.filter((cell) => cell.price).map((cell) => [cell.id, cell]));
export const GROUP_PROPERTIES = Object.fromEntries(
  Object.keys(GROUPS).map((group) => [group, BOARD.filter((cell) => cell.group === group).map((cell) => cell.id)]),
);

const chance = (id, text, short, effect) => ({ id: `chance-${id}`, deck: 'chance', text, short, effect });
const community = (id, text, short, effect) => ({ id: `community-${id}`, deck: 'community', text, short, effect });

export const CHANCE_CARDS = [
  chance(1, 'Переместитесь на улицу Арбат.', 'На Арбат', { type: 'move', target: 39 }),
  chance(2, 'Вперёд на поле «Вперёд». Получите 200 000 ₽.', 'На «Вперёд» +200 000 ₽', { type: 'move', target: 0 }),
  chance(3, 'Переместитесь на Площадь Маяковского. При проходе «Вперёд» получите 200 000 ₽.', 'На пл. Маяковского', { type: 'move', target: 24 }),
  chance(4, 'Переместитесь на улицу Полянку. При проходе «Вперёд» получите 200 000 ₽.', 'На Полянку', { type: 'move', target: 11 }),
  chance(5, 'Переместитесь на ближайший вокзал. Если он принадлежит другому игроку, заплатите двойную ренту.', 'Ближайший вокзал ×2', { type: 'nearest', kind: 'railroad', rentMultiplier: 2 }),
  chance(6, 'Переместитесь на ближайший вокзал. Если он принадлежит другому игроку, заплатите двойную ренту.', 'Ближайший вокзал ×2', { type: 'nearest', kind: 'railroad', rentMultiplier: 2 }),
  chance(7, 'Переместитесь на ближайшее коммунальное предприятие. Если оно в чужих руках, заплатите 10× сумму очков.', 'Ближайшее предприятие ×10', { type: 'nearest', kind: 'utility', rentMultiplier: 10 }),
  chance(8, 'Банк выплачивает вам дивиденды: получите 50 000 ₽.', '+50 000 ₽', { type: 'bank', amount: 50 }),
  chance(9, 'Бесплатное освобождение из тюрьмы. Оставьте карточку у себя.', 'Освобождение из тюрьмы', { type: 'jailCard', deck: 'chance' }),
  chance(10, 'Отойдите на 3 поля назад.', '−3 поля назад', { type: 'back', steps: 3 }),
  chance(11, 'Отправляйтесь в тюрьму. Не проходите «Вперёд» и не получайте 200 000 ₽.', 'В тюрьму', { type: 'jail' }),
  chance(12, 'Общий ремонт: заплатите 25 000 ₽ за каждый дом и 100 000 ₽ за каждый отель.', 'Ремонт 25/100 тыс.', { type: 'repairs', house: 25, hotel: 100 }),
  chance(13, 'Штраф за превышение скорости: заплатите 15 000 ₽.', '−15 000 ₽', { type: 'bank', amount: -15 }),
  chance(14, 'Поездка на Рижский вокзал. При проходе «Вперёд» получите 200 000 ₽.', 'На Рижский вокзал', { type: 'move', target: 5 }),
  chance(15, 'Заплатите каждому игроку по 50 000 ₽.', 'Каждому по 50 000 ₽', { type: 'payEach', amount: 50 }),
  chance(16, 'Ваш строительный кредит погашен: получите 150 000 ₽.', '+150 000 ₽', { type: 'bank', amount: 150 }),
];

export const COMMUNITY_CHEST_CARDS = [
  community(1, 'Вперёд на поле «Вперёд». Получите 200 000 ₽.', 'На «Вперёд» +200 000 ₽', { type: 'move', target: 0 }),
  community(2, 'Банковская ошибка в вашу пользу: получите 200 000 ₽.', '+200 000 ₽', { type: 'bank', amount: 200 }),
  community(3, 'Оплата врача: заплатите 50 000 ₽.', '−50 000 ₽', { type: 'bank', amount: -50 }),
  community(4, 'Доход от продажи ценных бумаг: получите 50 000 ₽.', '+50 000 ₽', { type: 'bank', amount: 50 }),
  community(5, 'Бесплатное освобождение из тюрьмы. Оставьте карточку у себя.', 'Освобождение из тюрьмы', { type: 'jailCard', deck: 'community' }),
  community(6, 'Отправляйтесь в тюрьму. Не проходите «Вперёд» и не получайте 200 000 ₽.', 'В тюрьму', { type: 'jail' }),
  community(7, 'Погашение отпускного фонда: получите 100 000 ₽.', '+100 000 ₽', { type: 'bank', amount: 100 }),
  community(8, 'Возврат подоходного налога: получите 20 000 ₽.', '+20 000 ₽', { type: 'bank', amount: 20 }),
  community(9, 'У вас день рождения: каждый игрок даёт вам по 10 000 ₽.', '+10 000 ₽ от каждого', { type: 'collectEach', amount: 10 }),
  community(10, 'Страховка жизни: получите 100 000 ₽.', '+100 000 ₽', { type: 'bank', amount: 100 }),
  community(11, 'Больничные расходы: заплатите 100 000 ₽.', '−100 000 ₽', { type: 'bank', amount: -100 }),
  community(12, 'Оплата обучения: заплатите 50 000 ₽.', '−50 000 ₽', { type: 'bank', amount: -50 }),
  community(13, 'Гонорар за консультацию: получите 25 000 ₽.', '+25 000 ₽', { type: 'bank', amount: 25 }),
  community(14, 'Уличный ремонт: заплатите 40 000 ₽ за каждый дом и 115 000 ₽ за каждый отель.', 'Ремонт 40/115 тыс.', { type: 'repairs', house: 40, hotel: 115 }),
  community(15, 'Второе место на конкурсе красоты: получите 10 000 ₽.', '+10 000 ₽', { type: 'bank', amount: 10 }),
  community(16, 'Вы получили наследство: 100 000 ₽.', '+100 000 ₽', { type: 'bank', amount: 100 }),
];

export const CARDS_BY_DECK = { chance: CHANCE_CARDS, community: COMMUNITY_CHEST_CARDS };

export const DICE_PROBABILITIES = [1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1].map((n) => n / 36);

// Внутренние значения движка — тысячи рублей. 1 = 1 000 ₽, 1500 = 1 500 000 ₽.
export const money = (value) => {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  return `${Math.round(amount * 1000).toLocaleString('ru-RU')} ₽`;
};

// Короткая запись для узких мест (клетки доски, чипы активов).
export const moneyShort = (value) => {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  return `${Math.round(amount).toLocaleString('ru-RU')} тыс.`;
};
