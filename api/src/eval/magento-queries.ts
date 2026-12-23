// Written before looking at any result of either system. Groups include the
// ones Magento should win: exact codes, plain keywords, colour and material
// (it indexes attributes, we index only name, description and SKUs).
export const QUERIES: Record<string, string[]> = {
  sku: ['WSH12', '24-MB01', 'MJ01', 'WSH12-28-Red', 'mt07'],
  keyword: [
    'yoga pants',
    'backpack',
    'hoodie',
    'running shorts',
    'watch',
    'tank top',
    'jacket',
    'water bottle',
  ],
  attribute: [
    'red shorts',
    'blue hoodie men',
    'cotton t-shirt',
    'black jacket women',
    'green tank',
    'fleece pullover',
  ],
  // Added after the first run showed that colours were not imported, written
  // before the fix was tested.
  attribute_new: [
    'purple leggings',
    'orange shirt for men',
    'white tee women',
    'yellow hoodie',
    'gray sweatpants',
    'blue shorts for men',
    'red jacket',
    'black bra',
  ],
  intent: [
    'something warm for winter',
    'clothes for hot weather',
    'what to wear for running in the rain',
    'gift for someone who does yoga',
    'bag for the gym',
    'carry my laptop to work',
    'stay dry while hiking',
    'comfortable clothes for lounging at home',
    'track my workout time',
    'exercise at home without a gym',
  ],
  typo: ['jaket', 'bakpack', 'yoga matt', 'hoody', 'runing shorts'],
  ukrainian: [
    'куртка',
    'рюкзак',
    'штани для йоги',
    'теплий одяг на зиму',
    'шорти для бігу',
    'сумка для спортзалу',
    'годинник',
    'подарунок для любителя йоги',
  ],
  other_languages: [
    'Regenjacke',
    'chaqueta de invierno',
    'sac de sport',
    'pantalones de yoga',
  ],
};
