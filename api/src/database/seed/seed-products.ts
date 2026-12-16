import type { NewProduct } from '../../products/products.schema.js';

export type SeedProduct = Pick<
  NewProduct,
  'sku' | 'name' | 'description' | 'priceCents'
>;

// Demo catalog for local dev and search-quality checks. Descriptions avoid
// the obvious query words on purpose, so vector search can find what
// full-text misses: e.g. "something warm for winter" → the down parka,
// although neither "warm" nor "winter" appears in its text.
export const seedProducts: SeedProduct[] = [
  // Outerwear
  {
    sku: 'OW-PARKA-01',
    name: 'Alpine Down Parka',
    description:
      'Hip-length parka filled with 700-fill goose down and a fur-trimmed hood. Rated to -25°C for long days on snowy streets.',
    priceCents: 32900,
  },
  {
    sku: 'OW-SHELL-02',
    name: 'Stormline Rain Shell',
    description:
      'Packable 3-layer shell with taped seams and pit zips. Sheds downpours on coastal hikes and folds into its own pocket.',
    priceCents: 18900,
  },
  {
    sku: 'OW-FLEECE-03',
    name: 'Ridge Grid Fleece',
    description:
      'Grid-back fleece mid layer that traps heat while letting sweat escape. Ideal under a shell on cold morning climbs.',
    priceCents: 8900,
  },
  {
    sku: 'OW-WIND-04',
    name: 'Featherweight Wind Jacket',
    description:
      'Ultralight nylon jacket weighing 90 g that blocks gusts on exposed ridgelines and trail runs.',
    priceCents: 9900,
  },
  {
    sku: 'OW-VEST-05',
    name: 'Summit Insulated Vest',
    description:
      'Synthetic-fill gilet that keeps your core toasty without restricting arm movement while splitting firewood.',
    priceCents: 11900,
  },
  {
    sku: 'OW-COAT-06',
    name: 'Harbor Wool Peacoat',
    description:
      'Double-breasted coat in heavy melton wool with a high storm collar for frosty city commutes.',
    priceCents: 24900,
  },
  {
    sku: 'OW-SOFT-07',
    name: 'Trailhead Softshell',
    description:
      'Stretchy, breathable softshell with a brushed lining and water-repellent finish for drizzly shoulder seasons.',
    priceCents: 14900,
  },
  {
    sku: 'OW-PONCHO-08',
    name: 'Festival Rain Poncho',
    description:
      'Roomy hooded poncho that covers you and your backpack. Snap sides, stuffs into a pouch.',
    priceCents: 2900,
  },

  // Bags
  {
    sku: 'BG-DUFFLE-01',
    name: 'Voyager Duffle Bag',
    description:
      '60-litre duffle with a water-resistant base, shoe compartment and stowable shoulder straps for weekend getaways.',
    priceCents: 7900,
  },
  {
    sku: 'BG-PACK-02',
    name: 'Daybreak Hiking Backpack',
    description:
      '28-litre pack with a ventilated back panel, hydration sleeve and hip-belt pockets for full-day trails.',
    priceCents: 12900,
  },
  {
    sku: 'BG-LAPTOP-03',
    name: 'Metro Laptop Messenger',
    description:
      'Crossbody messenger with a padded sleeve for 15-inch notebooks, quick-access phone pocket and luggage pass-through.',
    priceCents: 8900,
  },
  {
    sku: 'BG-TOTE-04',
    name: 'Market Canvas Tote',
    description:
      'Heavy waxed-canvas tote with leather handles. Hauls groceries, books or a picnic blanket.',
    priceCents: 4500,
  },
  {
    sku: 'BG-SLING-05',
    name: 'Urban Sling Pack',
    description:
      'Compact sling worn across the chest to keep keys, wallet and passport close in crowded places.',
    priceCents: 3900,
  },
  {
    sku: 'BG-ROLL-06',
    name: 'Carry-On Roller',
    description:
      'Hard-shell spinner that fits overhead bins, with TSA lock and compression straps inside.',
    priceCents: 19900,
  },
  {
    sku: 'BG-GYM-07',
    name: 'Training Gym Bag',
    description:
      'Ventilated shoe tunnel, wet pocket for damp towels and a bottle holder for after-work workouts.',
    priceCents: 4900,
  },
  {
    sku: 'MB03',
    name: 'Classic Leather Briefcase',
    description:
      'Full-grain leather briefcase with brass hardware and two document compartments for the office.',
    priceCents: 22900,
  },

  // Footwear
  {
    sku: 'FW-TRAIL-01',
    name: 'Granite Trail Runners',
    description:
      'Grippy lugged outsole and rock plate for technical descents. Drains fast after creek crossings.',
    priceCents: 13900,
  },
  {
    sku: 'FW-BOOT-02',
    name: 'Tundra Insulated Boots',
    description:
      'Waterproof leather boots with 400 g insulation and a slush-proof gaiter for icy sidewalks.',
    priceCents: 17900,
  },
  {
    sku: 'FW-ROAD-03',
    name: 'Tempo Road Running Shoes',
    description:
      'Springy foam midsole and breathable mesh upper for daily miles and race-day tempo efforts.',
    priceCents: 12900,
  },
  {
    sku: 'FW-SANDAL-04',
    name: 'Riverbed Sport Sandals',
    description:
      'Quick-dry webbing straps and a sticky sole for rafting trips and beach days.',
    priceCents: 6900,
  },
  {
    sku: 'FW-HIKE-05',
    name: 'Summit Mid Hiking Boots',
    description:
      'Ankle-supporting mid-cut boots with a waterproof membrane for multi-day backpacking.',
    priceCents: 16900,
  },
  {
    sku: 'FW-SLIP-06',
    name: 'Cabin Shearling Slippers',
    description:
      'Suede moccasins lined with real shearling for lazy mornings by the fireplace.',
    priceCents: 5900,
  },
  {
    sku: 'FW-OFFICE-07',
    name: 'Oxford Dress Shoes',
    description:
      'Goodyear-welted calfskin oxfords that pair with suits for weddings and interviews.',
    priceCents: 18900,
  },

  // Tops
  {
    sku: 'TP-TEE-01',
    name: 'Everyday Cotton Tee',
    description:
      'Organic cotton crew neck in a relaxed fit. Soft, breathable, washes well.',
    priceCents: 2500,
  },
  {
    sku: 'TP-BASE-02',
    name: 'Merino Base Layer Top',
    description:
      'Fine merino long-sleeve that regulates temperature and resists odor on multi-day treks.',
    priceCents: 7900,
  },
  {
    sku: 'TP-HOOD-03',
    name: 'Weekend Pullover Hoodie',
    description:
      'Brushed-back French terry hoodie with a kangaroo pocket for lounging on the couch.',
    priceCents: 5900,
  },
  {
    sku: 'TP-SHIRT-04',
    name: 'Linen Button-Down Shirt',
    description:
      'Airy linen shirt that stays cool on hot, humid afternoons at the seaside.',
    priceCents: 6900,
  },
  {
    sku: 'TP-RUN-05',
    name: 'Pace Running Singlet',
    description:
      'Featherlight mesh tank that wicks moisture during summer marathons.',
    priceCents: 3500,
  },
  {
    sku: 'TP-SWEAT-06',
    name: 'Fisherman Cable Sweater',
    description:
      'Chunky hand-knit wool sweater for crisp autumn evenings and snowy cabin weekends.',
    priceCents: 11900,
  },
  {
    sku: 'TP-POLO-07',
    name: 'Clubhouse Pique Polo',
    description:
      'Classic pique polo with a ribbed collar, smart enough for a round of golf or casual Friday.',
    priceCents: 4900,
  },
  {
    sku: 'TP-UV-08',
    name: 'Sun Hoodie UPF 50',
    description:
      'Lightweight hooded top that blocks UV rays while fishing, paddling or hiking in the desert.',
    priceCents: 5500,
  },

  // Bottoms
  {
    sku: 'BT-HIKE-01',
    name: 'Switchback Hiking Pants',
    description:
      'Stretch nylon trousers with zip-off legs that convert to shorts when the trail heats up.',
    priceCents: 8900,
  },
  {
    sku: 'BT-JEAN-02',
    name: 'Selvedge Slim Jeans',
    description:
      'Raw Japanese selvedge denim that fades to your shape over months of wear.',
    priceCents: 12900,
  },
  {
    sku: 'BT-JOG-03',
    name: 'Lounge Joggers',
    description:
      'Tapered fleece sweatpants with an elastic cuff for rest days and long flights.',
    priceCents: 5400,
  },
  {
    sku: 'BT-SHORT-04',
    name: 'Stride Running Shorts',
    description:
      '5-inch split shorts with a built-in liner and a zip pocket for gels and keys.',
    priceCents: 3900,
  },
  {
    sku: 'BT-SKI-05',
    name: 'Powder Ski Pants',
    description:
      'Insulated, waterproof bibs with reinforced cuffs and thigh vents for deep days on the slopes.',
    priceCents: 21900,
  },
  {
    sku: 'BT-CHINO-06',
    name: 'Office Stretch Chinos',
    description:
      'Wrinkle-resistant chinos that move with you from the desk to dinner.',
    priceCents: 6900,
  },

  // Yoga & fitness
  {
    sku: 'YG-MAT-01',
    name: 'Grounded Yoga Mat',
    description:
      'Natural rubber mat with a grippy top layer that stays put during sweaty vinyasa flows.',
    priceCents: 8900,
  },
  {
    sku: 'YG-LEG-02',
    name: 'Flow High-Rise Leggings',
    description:
      'Buttery-soft leggings with a hidden waistband pocket, squat-proof for studio classes.',
    priceCents: 7800,
  },
  {
    sku: 'YG-BLOCK-03',
    name: 'Cork Yoga Block',
    description:
      'Sustainable cork block that helps beginners reach poses and deepen stretches.',
    priceCents: 1900,
  },
  {
    sku: 'FT-KB-04',
    name: 'Cast Iron Kettlebell 16 kg',
    description:
      'Single-piece cast kettlebell with a wide handle for swings, snatches and goblet squats at home.',
    priceCents: 6500,
  },
  {
    sku: 'FT-BAND-05',
    name: 'Resistance Band Set',
    description:
      'Five latex loops from light to extra heavy for travel workouts and physio rehab.',
    priceCents: 2900,
  },
  {
    sku: 'FT-ROLL-06',
    name: 'Foam Recovery Roller',
    description:
      'Textured roller that kneads tight calves and IT bands after long runs.',
    priceCents: 3400,
  },
  {
    sku: 'FT-BOTTLE-07',
    name: 'Insulated Steel Bottle 750 ml',
    description:
      'Double-wall vacuum bottle that keeps drinks icy for 24 hours or hot for 12.',
    priceCents: 3200,
  },

  // Accessories
  {
    sku: 'AC-BEANIE-01',
    name: 'Merino Rib Beanie',
    description:
      'Snug ribbed hat in soft merino that keeps ears cozy on frosty mornings.',
    priceCents: 2900,
  },
  {
    sku: 'AC-GLOVE-02',
    name: 'Touchscreen Liner Gloves',
    description:
      'Thin stretch gloves with conductive fingertips so you can text without exposing your hands to the cold.',
    priceCents: 2400,
  },
  {
    sku: 'AC-SCARF-03',
    name: 'Cashmere Blend Scarf',
    description: 'Oversized scarf in a cashmere-wool blend, a perfect gift.',
    priceCents: 6900,
  },
  {
    sku: 'AC-CAP-04',
    name: 'Trucker Mesh Cap',
    description:
      'Curved-brim cap with a breathable mesh back for sunny afternoons outdoors.',
    priceCents: 2200,
  },
  {
    sku: 'AC-SUN-05',
    name: 'Polarized Sport Sunglasses',
    description:
      'Wraparound polarized lenses that cut glare on water and snow.',
    priceCents: 8900,
  },
  {
    sku: 'AC-SOCK-06',
    name: 'Cushioned Hiking Socks',
    description:
      'Merino-blend crew socks with padded heels that prevent blisters over long miles.',
    priceCents: 1800,
  },
  {
    sku: 'AC-WATCH-07',
    name: 'Trail GPS Watch',
    description:
      'Rugged watch with GPS tracking, heart-rate sensor and two-week battery for ultramarathons.',
    priceCents: 34900,
  },
  {
    sku: 'AC-BELT-08',
    name: 'Leather Dress Belt',
    description: 'Italian leather belt with a brushed nickel buckle.',
    priceCents: 4900,
  },

  // Camping
  {
    sku: 'CP-TENT-01',
    name: 'Basecamp 2-Person Tent',
    description:
      'Freestanding dome with two doors and a full-coverage fly that stands up to mountain storms.',
    priceCents: 29900,
  },
  {
    sku: 'CP-BAG-02',
    name: 'Arctic Sleeping Bag -15°C',
    description:
      'Mummy bag with hydrophobic down and a draft collar for nights below freezing.',
    priceCents: 27900,
  },
  {
    sku: 'CP-PAD-03',
    name: 'Inflatable Sleeping Pad',
    description:
      'Insulated air pad that packs to the size of a water bottle and cushions rocky ground.',
    priceCents: 12900,
  },
  {
    sku: 'CP-STOVE-04',
    name: 'Compact Camp Stove',
    description:
      'Canister stove that boils a litre of water in three minutes for backcountry meals and coffee.',
    priceCents: 5900,
  },
  {
    sku: 'CP-LAMP-05',
    name: 'Rechargeable Headlamp',
    description:
      '400-lumen headlamp with red night mode and USB-C charging for pre-dawn starts.',
    priceCents: 4900,
  },
  {
    sku: 'CP-CHAIR-06',
    name: 'Folding Camp Chair',
    description:
      'Lightweight chair with a cup holder that sets up in seconds around the campfire.',
    priceCents: 6900,
  },
  {
    sku: 'CP-FILTER-07',
    name: 'Squeeze Water Filter',
    description:
      'Removes bacteria and protozoa so you can drink straight from mountain streams.',
    priceCents: 3900,
  },
];
