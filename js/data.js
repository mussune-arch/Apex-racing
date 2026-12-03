// ============================================================
//  APEX DRIFT — oyun verileri: arabalar, parçalar, pistler, kayıt
// ============================================================

export const CARS = [
  {
    id: 'ctsv', name: 'Cadillac CTS-V Race', cls: 'GT Sedan', price: 0, drive: 'RWD', model: 'ctsv',
    desc: 'Ağır ama dengeli V8 yarış sedanı. Kariyere başlamak için ideal.',
    mass: 1450, hp: 500, peakRpm: 5400, redline: 6800, idle: 850, cyl: 8,
    wheelbase: 2.88, track: 1.62, wheelR: 0.34, tireW: 0.28, frontWeight: 0.53, cgH: 0.46,
    gears: [2.97, 2.07, 1.43, 1.13, 0.92, 0.78], final: 3.7, steer: 33,
    style: 'muscle', color: '#c8102e', finish: 'parlak',
    credit: '2004 Cadillac CTS-V race car — ' + 'Dave Love (Sketchfab), CC BY 4.0',
    body: { L: 4.9, W: 1.92, H: 1.40, noseY: 0.62, hoodY: 0.86, deckY: 0.98, wsBase: 0.55, roofF: -0.2, roofR: -1.15, rwBase: -1.75, roofH: 1.40, botY: 0.2, fOver: 0.95 },
  },
  {
    id: 'clk', name: 'Mercedes-Benz CLK DTM', cls: 'DTM Turing', price: 30000, drive: 'RWD', model: 'clk',
    desc: 'Hafif, yüksek devirli V8 ve agresif aero. Virajlarda çok çevik.',
    mass: 1080, hp: 470, peakRpm: 7000, redline: 8500, idle: 1000, cyl: 8,
    wheelbase: 2.72, track: 1.60, wheelR: 0.33, tireW: 0.28, frontWeight: 0.51, cgH: 0.40,
    gears: [3.2, 2.3, 1.75, 1.4, 1.15, 0.96], final: 3.9, steer: 32,
    style: 'coupe', color: '#c0c6cc', finish: 'metalik',
    credit: '2002 Mercedes-Benz CLK DTM — Dave Love (Sketchfab), CC BY 4.0',
    body: { L: 4.65, W: 1.94, H: 1.25, noseY: 0.5, hoodY: 0.78, deckY: 0.92, wsBase: 0.7, roofF: 0.0, roofR: -0.9, rwBase: -1.6, roofH: 1.25, botY: 0.15, fOver: 1.0 },
  },
  {
    id: 'm3gtr', name: 'BMW M3 GTR', cls: 'GT2', price: 42000, drive: 'RWD', model: 'm3gtr',
    desc: 'Çığlık atan 4.0 V8, mükemmel denge. Dayanıklılık yarışlarının efsanesi.',
    mass: 1120, hp: 460, peakRpm: 7200, redline: 8800, idle: 1000, cyl: 8,
    wheelbase: 2.73, track: 1.62, wheelR: 0.335, tireW: 0.29, frontWeight: 0.50, cgH: 0.42,
    gears: [3.1, 2.25, 1.72, 1.38, 1.15, 0.97], final: 3.8, steer: 32,
    style: 'coupe', color: '#f5f5f5', finish: 'parlak',
    credit: 'BMW M3 GTR GT2 — Dave Love (Sketchfab), CC BY 4.0',
    body: { L: 4.6, W: 1.96, H: 1.30, noseY: 0.52, hoodY: 0.8, deckY: 0.95, wsBase: 0.65, roofF: -0.05, roofR: -0.95, rwBase: -1.6, roofH: 1.30, botY: 0.15, fOver: 0.95 },
  },
  {
    id: 'corvette', name: 'Chevrolet Corvette C6.R', cls: 'GT1', price: 65000, drive: 'RWD', model: 'corvette',
    desc: '7.0 litre V8 gücü, uzun düzlüklerin hakimi.',
    mass: 1245, hp: 590, peakRpm: 5800, redline: 7200, idle: 850, cyl: 8,
    wheelbase: 2.69, track: 1.64, wheelR: 0.34, tireW: 0.31, frontWeight: 0.50, cgH: 0.40,
    gears: [2.9, 2.1, 1.6, 1.28, 1.05, 0.88], final: 3.6, steer: 31,
    style: 'super', color: '#ffc20e', finish: 'parlak',
    credit: '2010 Chevrolet Corvette C6.R — Dave Love (Sketchfab), CC BY 4.0',
    body: { L: 4.6, W: 2.0, H: 1.22, noseY: 0.45, hoodY: 0.72, deckY: 0.95, wsBase: 0.6, roofF: -0.2, roofR: -1.0, rwBase: -1.7, roofH: 1.22, botY: 0.14, fOver: 1.0 },
  },
  {
    id: 'r8c', name: 'Audi R8C', cls: 'Le Mans Prototip', price: 110000, drive: 'RWD', model: 'r8c',
    desc: 'Kapalı kokpitli Le Mans prototipi. Devasa basma kuvveti, inanılmaz viraj hızı.',
    mass: 950, hp: 610, peakRpm: 6500, redline: 7800, idle: 1100, cyl: 8,
    wheelbase: 2.73, track: 1.62, wheelR: 0.33, tireW: 0.31, frontWeight: 0.42, cgH: 0.34,
    gears: [3.0, 2.2, 1.7, 1.38, 1.15, 0.98], final: 3.7, steer: 30, aeroBase: 1.0,
    style: 'super', color: '#d0d4da', finish: 'metalik',
    credit: '1999 Audi R8C — Dave Love (Sketchfab), CC BY 4.0',
    body: { L: 4.65, W: 1.98, H: 1.08, noseY: 0.35, hoodY: 0.6, deckY: 0.9, wsBase: 0.9, roofF: 0.15, roofR: -0.7, rwBase: -1.8, roofH: 1.08, botY: 0.1, fOver: 1.0 },
  },
  {
    id: 'eb110', name: 'Bugatti EB110 LM', cls: 'GT1 Süper Araba', price: 140000, drive: 'RWD', model: 'eb110',
    desc: 'Dört turbolu V12 ve 650 beygir. Le Mans için hazırlanmış efsanevi süper araba.',
    mass: 1250, hp: 650, peakRpm: 7600, redline: 8750, idle: 1000, cyl: 12,
    wheelbase: 2.55, track: 1.60, wheelR: 0.33, tireW: 0.3, frontWeight: 0.42, cgH: 0.38,
    gears: [3.1, 2.25, 1.73, 1.39, 1.15, 0.98], final: 3.6, steer: 31,
    style: 'super', color: '#1f4fbf', finish: 'metalik',
    credit: '1994 Bugatti EB110 LM — Dave Love (Sketchfab), CC BY 4.0',
    body: { L: 4.45, W: 1.94, H: 1.12, noseY: 0.42, hoodY: 0.66, deckY: 0.92, wsBase: 0.95, roofF: 0.1, roofR: -0.75, rwBase: -1.8, roofH: 1.12, botY: 0.12, fOver: 1.0 },
  },
  {
    // sana özel: listede görünmez, yalnızca gizli kodla açılır. 6. viteste devir kesmez (sabit güç, sınırsız hız)
    id: 'phantom', name: 'APEX Phantom X', cls: 'Sana Özel · Sınırsız', price: 0, drive: 'AWD', model: 'eb110',
    exclusive: true, unlimited: true,
    desc: 'Tek bir sahibi olan prototip. Dört turbolu V12, dört çeker ve tavan hızı olmayan şanzıman: 6. viteste devir kesmez, gaz açık kaldıkça hızlanmaya devam eder.',
    mass: 1180, hp: 1350, peakRpm: 7800, redline: 9200, idle: 1050, cyl: 12,
    wheelbase: 2.55, track: 1.60, wheelR: 0.33, tireW: 0.32, frontWeight: 0.44, cgH: 0.34,
    gears: [2.9, 2.05, 1.58, 1.27, 1.04, 0.86], final: 3.4, steer: 31, aeroBase: 1.1,
    style: 'super', color: '#5a16d8', finish: 'inci',
    defPaint: { color2: '#0b0b10', livery: 'stripes', lcolor: '#ffd24a', plate: 'PHANTOM', number: 1, neon: '#7b2ff7', caliper: '#ffd24a' },
    credit: '1994 Bugatti EB110 LM — Dave Love (Sketchfab), CC BY 4.0 (özel kaplama)',
    body: { L: 4.45, W: 1.94, H: 1.12, noseY: 0.42, hoodY: 0.66, deckY: 0.92, wsBase: 0.95, roofF: 0.1, roofR: -0.75, rwBase: -1.8, roofH: 1.12, botY: 0.12, fOver: 1.0 },
  },
];
// level 0 = stok. Her seviyenin fiyatı ve etkisi
export const PARTS = {
  engine: {
    name: 'Motor', icon: '⚙️', focus: 'front',
    levels: [
      { n: 'Stok Motor', p: 0, power: 1.0, rev: 0 },
      { n: 'Sokak Paketi (Kam + Enjektör)', p: 4500, power: 1.10, rev: 200 },
      { n: 'Spor Blok (Dövme Piston)', p: 11000, power: 1.22, rev: 400 },
      { n: 'Yarış Motoru (Tam Revizyon)', p: 24000, power: 1.38, rev: 700 },
    ],
  },
  turbo: {
    name: 'Turbo', icon: '🌀', focus: 'front',
    levels: [
      { n: 'Yok (Atmosferik)', p: 0, boost: 0, lag: 0 },
      { n: 'Küçük Turbo', p: 6000, boost: 0.22, lag: 0.35 },
      { n: 'Büyük Turbo', p: 13000, boost: 0.42, lag: 0.7 },
      { n: 'İkiz Turbo (Twin)', p: 26000, boost: 0.6, lag: 0.45 },
    ],
  },
  nitro: {
    name: 'Nitro (N₂O)', icon: '🔥', focus: 'rear',
    levels: [
      { n: 'Yok', p: 0, cap: 0, pow: 0 },
      { n: 'Tek Tüp (50 shot)', p: 3500, cap: 4.5, pow: 0.35 },
      { n: 'Çift Tüp (100 shot)', p: 8500, cap: 7.5, pow: 0.45 },
      { n: 'Yarış Kiti (150 shot, ıslak)', p: 17000, cap: 10, pow: 0.6 },
    ],
  },
  exhaust: {
    name: 'Egzoz', icon: '💨', focus: 'rear',
    levels: [
      { n: 'Stok Egzoz', p: 0, power: 1.0, tone: 0 },
      { n: 'Spor Arka Susturucu', p: 1800, power: 1.03, tone: 1 },
      { n: 'Cat-Back Paslanmaz', p: 4200, power: 1.05, tone: 2 },
      { n: 'Düz Boru (Straight Pipe)', p: 8000, power: 1.08, tone: 3 },
    ],
  },
  ecu: {
    name: 'ECU / Beyin', icon: '💾', focus: 'front',
    levels: [
      { n: 'Fabrika Yazılımı', p: 0, power: 1.0, rev: 0 },
      { n: 'Stage 1 Map', p: 2500, power: 1.04, rev: 150 },
      { n: 'Stage 2 Map + Launch', p: 6000, power: 1.08, rev: 300 },
      { n: 'Standalone Yarış Beyni', p: 12000, power: 1.12, rev: 500 },
    ],
  },
  gearbox: {
    name: 'Şanzıman', icon: '🔧', focus: 'side',
    levels: [
      { n: 'Stok Şanzıman', p: 0, shift: 0.32, tunable: false },
      { n: 'Kısa Vites Kolu', p: 3000, shift: 0.22, tunable: false },
      { n: 'Spor Kapalı Oran', p: 9000, shift: 0.14, tunable: true },
      { n: 'Sıralı Yarış (Sequential)', p: 20000, shift: 0.06, tunable: true },
    ],
  },
  diff: {
    name: 'Diferansiyel', icon: '⛓️', focus: 'rear',
    levels: [
      { n: 'Açık Diferansiyel', p: 0, lock: 0.08, tunable: false },
      { n: '1.5 Yollu LSD', p: 4000, lock: 0.45, tunable: true },
      { n: '2 Yollu LSD', p: 8000, lock: 0.7, tunable: true },
      { n: 'Kaynaklı (Welded) Drift', p: 2500, lock: 1.0, tunable: false },
    ],
  },
  tires: {
    name: 'Lastikler', icon: '🛞', focus: 'wheel',
    levels: [
      { n: 'Ekonomik Yol', p: 0, mu: 1.0, tail: 0.78, drift: false },
      { n: 'Sokak Performans', p: 2500, mu: 1.08, tail: 0.78, drift: false },
      { n: 'Yarı Slick', p: 6500, mu: 1.2, tail: 0.74, drift: false },
      { n: 'Tam Slick (Yarış)', p: 12000, mu: 1.32, tail: 0.7, drift: false },
      { n: 'Drift Lastiği', p: 5000, mu: 1.04, tail: 0.92, drift: true },
    ],
  },
  suspension: {
    name: 'Süspansiyon', icon: '🔩', focus: 'wheel',
    levels: [
      { n: 'Stok Amortisör', p: 0, adj: 0 },
      { n: 'Spor Yay + Amortisör', p: 3500, adj: 1 },
      { n: 'Ayarlı Coilover', p: 9000, adj: 2 },
      { n: 'Yarış Coilover (3 yollu)', p: 18000, adj: 3 },
    ],
  },
  brakes: {
    name: 'Frenler', icon: '🛑', focus: 'wheel',
    levels: [
      { n: 'Stok Frenler', p: 0, torque: 2600 },
      { n: 'Spor Balata + Disk', p: 2500, torque: 3100 },
      { n: '6 Pistonlu Big Brake Kit', p: 7500, torque: 3700 },
      { n: 'Karbon Seramik', p: 16000, torque: 4300 },
    ],
  },
  weight: {
    name: 'Hafifletme', icon: '🪶', focus: 'side',
    levels: [
      { n: 'Stok', p: 0, kg: 0 },
      { n: 'Arka Koltuk Sökümü', p: 1500, kg: 45 },
      { n: 'Karbon Kaput + Bagaj', p: 7000, kg: 95 },
      { n: 'Tam Yarış Kabini (Kafes)', p: 15000, kg: 150 },
    ],
  },
  aero: {
    name: 'Aerodinamik', icon: '🪽', focus: 'rear',
    levels: [
      { n: 'Stok Gövde', p: 0, cl: 0.0, drag: 0 },
      { n: 'Ön Lip + Bagaj Spoileri', p: 2000, cl: 0.35, drag: 0.03 },
      { n: 'Ducktail + Difüzör', p: 5500, cl: 0.75, drag: 0.06 },
      { n: 'GT Kanat + Splitter', p: 12000, cl: 1.35, drag: 0.12 },
    ],
  },
  steering: {
    name: 'Direksiyon / Açı Kiti', icon: '🎯', focus: 'wheel',
    levels: [
      { n: 'Stok Direksiyon', p: 0, add: 0 },
      { n: 'Hızlı Direksiyon Kutusu', p: 2000, add: 6 },
      { n: 'Drift Açı Kiti', p: 6000, add: 16 },
      { n: 'Pro Açı Kiti (Lock Kit)', p: 11000, add: 28 },
    ],
  },
};
export const PART_ORDER = ['engine', 'turbo', 'nitro', 'ecu', 'exhaust', 'gearbox', 'diff', 'tires', 'suspension', 'brakes', 'weight', 'aero', 'steering'];

// Tuning parametreleri: [anahtar, etiket, min, max, adım, birim, varsayılan, gereken parça & seviye]
export const TUNE = [
  { group: 'Süspansiyon', items: [
    { k: 'springF', l: 'Ön yay sertliği', min: 25, max: 120, s: 1, u: 'kN/m', d: 52, req: ['suspension', 1] },
    { k: 'springR', l: 'Arka yay sertliği', min: 25, max: 120, s: 1, u: 'kN/m', d: 48, req: ['suspension', 1] },
    { k: 'damperF', l: 'Ön amortisör', min: 1.5, max: 9, s: 0.1, u: 'kNs/m', d: 4.2, req: ['suspension', 2] },
    { k: 'damperR', l: 'Arka amortisör', min: 1.5, max: 9, s: 0.1, u: 'kNs/m', d: 4.0, req: ['suspension', 2] },
    { k: 'rideF', l: 'Ön sürüş yüksekliği', min: -70, max: 40, s: 1, u: 'mm', d: 0, req: ['suspension', 2] },
    { k: 'rideR', l: 'Arka sürüş yüksekliği', min: -70, max: 40, s: 1, u: 'mm', d: 0, req: ['suspension', 2] },
    { k: 'arbF', l: 'Ön viraj demiri', min: 0, max: 40, s: 1, u: 'kN/m', d: 14, req: ['suspension', 1] },
    { k: 'arbR', l: 'Arka viraj demiri', min: 0, max: 40, s: 1, u: 'kN/m', d: 10, req: ['suspension', 1] },
    { k: 'camberF', l: 'Ön kamber', min: -6, max: 0, s: 0.1, u: '°', d: -1.0, req: ['suspension', 2] },
    { k: 'camberR', l: 'Arka kamber', min: -5, max: 0, s: 0.1, u: '°', d: -0.6, req: ['suspension', 2] },
    { k: 'toeR', l: 'Arka toe', min: -0.5, max: 0.5, s: 0.05, u: '°', d: 0.1, req: ['suspension', 3] },
  ]},
  { group: 'Lastik & Fren', items: [
    { k: 'pressF', l: 'Ön lastik basıncı', min: 20, max: 42, s: 0.5, u: 'psi', d: 32, req: null },
    { k: 'pressR', l: 'Arka lastik basıncı', min: 20, max: 42, s: 0.5, u: 'psi', d: 32, req: null },
    { k: 'brakeBias', l: 'Fren dengesi (ön)', min: 45, max: 80, s: 1, u: '%', d: 64, req: ['brakes', 1] },
    { k: 'brakePow', l: 'Fren gücü', min: 60, max: 120, s: 1, u: '%', d: 100, req: ['brakes', 2] },
    { k: 'hbPow', l: 'El freni gücü', min: 40, max: 200, s: 5, u: '%', d: 100, req: null },
  ]},
  { group: 'Aktarma', items: [
    { k: 'final', l: 'Son oran (final drive)', min: 2.6, max: 5.2, s: 0.01, u: ':1', d: null, req: ['gearbox', 2] },
    { k: 'gearSpread', l: 'Vites açıklığı', min: 0.8, max: 1.2, s: 0.01, u: 'x', d: 1.0, req: ['gearbox', 3] },
    { k: 'diffLock', l: 'LSD kilit oranı', min: 0, max: 100, s: 1, u: '%', d: null, req: ['diff', 1] },
    { k: 'awdSplit', l: 'AWD arka tork payı', min: 30, max: 90, s: 1, u: '%', d: 62, req: ['diff', 1], awd: true },
  ]},
  { group: 'Motor & Güç Artırıcı', items: [
    { k: 'boost', l: 'Turbo basıncı', min: 40, max: 130, s: 1, u: '%', d: 100, req: ['turbo', 1] },
    { k: 'nitroPow', l: 'Nitro gücü / süre', min: 50, max: 150, s: 1, u: '%', d: 100, req: ['nitro', 1] },
    { k: 'revLimit', l: 'Devir sınırlayıcı', min: -800, max: 400, s: 50, u: 'rpm', d: 0, req: ['ecu', 2] },
    { k: 'launch', l: 'Kalkış devri', min: 2000, max: 6500, s: 100, u: 'rpm', d: 3500, req: ['ecu', 2] },
  ]},
  { group: 'Aero & Direksiyon', items: [
    { k: 'wing', l: 'Kanat açısı', min: 0, max: 100, s: 1, u: '%', d: 50, req: ['aero', 2] },
    { k: 'aeroBal', l: 'Aero dengesi (ön)', min: 25, max: 60, s: 1, u: '%', d: 40, req: ['aero', 1] },
    { k: 'steerLock', l: 'Direksiyon açısı', min: 70, max: 100, s: 1, u: '%', d: 100, req: null },
    { k: 'steerSpeed', l: 'Direksiyon hızı', min: 50, max: 150, s: 1, u: '%', d: 100, req: null },
  ]},
];

export const PAINT_PRESETS = ['#c8102e', '#ff5a1f', '#f2b705', '#7ed321', '#00c2a8', '#1f6feb', '#7b2ff7', '#ff2e88', '#f5f5f5', '#9aa4ad', '#2b2f36', '#0b0c0e'];
export const FINISHES = { parlak: 'Parlak', metalik: 'Metalik', mat: 'Mat', inci: 'İnci (Sedef)', krom: 'Krom', karbon: 'Saten' };
export const RIMS = ['Klasik 5 Kol', 'Mesh (Ağ)', 'Türbin', 'Derin Çanak', 'Y-Kol', 'Monoblok 10'];

export const TRACKS = [
  {
    id: 'monaco', name: 'Monaco Riviera', desc: 'Yatlarla dolu liman boyunca start, yokuş yukarı kumarhane meydanı, sıkı firkete ve deniz kenarında uzun tünel. Dar sokaklar, bariyerler hata affetmez.',
    pts: [[0, 0], [0, 250], [30, 300], [150, 370], [250, 370], [290, 330], [270, 280], [320, 250], [330, 200], [300, 150], [420, 120], [440, 60], [400, -60], [300, -80], [220, -40], [190, -60], [60, -60], [30, -90], [0, -60]],
    fillet: [20, 20, 40, 40, 30, 18, 18, 25, 10, 40, 60, 40, 40, 20, 8, 20, 10, 18, 14],
    width: 13, runoff: 2.5, theme: 'monaco', tod: 'day', laps: 3,
  },
  {
    id: 'tokyo', name: 'Tokyo Sakura', desc: 'Sakura ağaçları, neon tabelalar ve torii kapılarıyla dar Tokyo sokakları. Düşen taçyapraklarının arasından yarış.',
    // başlangıç çizgisi uzun düzlüğün ortasında (ilk nokta düz bir ara nokta)
    pts: [[260, 0], [520, 0], [600, 90], [600, 300], [420, 300], [420, 460], [120, 460], [120, 300], [-80, 300], [-80, 120], [0, 120], [0, 0]],
    fillet: [0, 70, 70, 60, 60, 60, 60, 60, 60, 38, 38, 50],
    width: 16, runoff: 4, theme: 'tokyo', tod: 'sunset', laps: 3,
  },
  {
    id: 'harbor', name: 'Liman Şehri', desc: 'Konteynerler, vinçler ve gökdelenler arasında teknik bir şehir pisti.',
    R: 240, sx: 1.3, sz: 0.85, h: [[2, 0.18, 0.3], [3, 0.13, 1.1], [4, 0.07, 2.0], [5, 0.045, 0.7]],
    width: 14, runoff: 4, theme: 'city', tod: 'night', laps: 3,
  },
  {
    id: 'mountain', name: 'Orman Yarış Yolu', desc: 'Sisli ormanın içinden kıvrılan dağ yolu: taş istinat duvarları, kırmızı-beyaz beton bariyerler, sarı çift şerit ve yamaçlarda sık ağaçlar.',
    R: 340, sx: 1.1, sz: 0.95, h: [[2, 0.2, 0], [3, 0.12, 2], [4, 0.07, 0.5], [6, 0.03, 1], [7, 0.018, 2.5]],
    width: 12, runoff: 2.5, theme: 'forest', tod: 'day', laps: 3,
  },
  {
    id: 'drift', name: 'Drift Arenası', desc: 'Geniş beton alan, konilerle çevrili drift parkuru.',
    R: 150, sx: 1.25, sz: 0.85, h: [[2, 0.14, 0], [3, 0.15, 1], [4, 0.08, 2], [5, 0.03, 0.4]],
    width: 24, runoff: 5, theme: 'industrial', tod: 'sunset', laps: 4,
  },
  {
    id: 'desert', name: 'Kanyon Otoyolu', desc: 'Kızıl kanyonlarda yüksek hızlı uzun düzlükler.',
    R: 430, sx: 1.35, sz: 0.8, h: [[2, 0.2, 0.4], [3, 0.06, 0], [5, 0.015, 1]],
    width: 16, runoff: 7, theme: 'desert', tod: 'day', laps: 2,
  },
  {
    id: 'neon', name: 'Neon Bulvarı', desc: 'Gökdelenlerin arasından geçen uzun düzlükler ve sert frenleme noktaları.',
    R: 300, sx: 1.5, sz: 0.7, h: [[2, 0.24, 0.9], [3, 0.08, 0.2], [4, 0.06, 1.6], [6, 0.02, 0.3]],
    width: 15, runoff: 4, theme: 'city', tod: 'night', laps: 3,
  },
  {
    id: 'alpine', name: 'Alp Geçidi', desc: 'Karlı zirvelerin eteğinde buz gibi asfalt. Pist dışı kar, tutunma yok.',
    R: 320, sx: 1.0, sz: 1.05, h: [[2, 0.16, 1.4], [3, 0.14, 0.6], [5, 0.05, 2.2], [7, 0.015, 0.9]],
    width: 13, runoff: 6, theme: 'snow', tod: 'day', laps: 3,
  },
];

export const MODES = {
  race: { name: 'Yarış', desc: 'Yapay zekâya karşı tur yarışı' },
  drift: { name: 'Drift', desc: 'Süre içinde en yüksek drift puanını topla' },
  time: { name: 'Zamana Karşı', desc: 'Tek başına en iyi tur zamanı' },
  free: { name: 'Serbest Sürüş', desc: 'Kural yok, sadece sür' },
};

// ------------------------------------------------------------
//  Kayıt sistemi
// ------------------------------------------------------------
const SAVE_KEY = 'apexdrift.save.v1';

export function defaultTune(car) {
  const t = {};
  for (const g of TUNE) for (const it of g.items) t[it.k] = it.d;
  t.final = car.final;
  t.diffLock = null;
  return t;
}

function defaultCarSave(car) {
  const parts = {};
  for (const k of PART_ORDER) parts[k] = 0;
  return {
    parts, owned: Object.fromEntries(PART_ORDER.map(k => [k, [0]])),
    tune: defaultTune(car),
    paint: { color: car.color, finish: car.finish, color2: '#111111', rim: 0, rimColor: '#c9ced6', caliper: '#d71920', neon: 'none', tint: 0.75, plate: 'APEX', livery: 'none', lcolor: '#ffffff', number: 7, ...(car.defPaint || {}) },
  };
}

export const DEFAULT_SETTINGS = {
  quality: 'high', rtx: false, rtxReflections: true, rtxAO: true, rtxCube: true,
  shadows: true, bloom: true, resScale: 1, fov: 62, showFps: true, shake: 1,
  master: 0.8, engineVol: 0.9, sfxVol: 0.8,
  gearbox: 'auto', abs: true, tcs: true, driftAssist: 0.5, steerSens: 1, driveModel: 'arcade', drivingAssist: 'full', drivingLine: 'full',
  camera: 0, units: 'kmh', damage: true, music: 0.5, mirror: true, autoRes: true,
  // mobil: direksiyon tipi (buttons | slide | tilt), otomatik gaz, hassasiyet, eğim ters, titreşim
  mSteer: 'buttons', mAutoGas: false, mSens: 1, mTiltInv: false, mHaptics: true,
};

// kayıt yuvası: giriş yapılmışsa ilerleme hesaba okunur/yazılır (account.js), yoksa misafir anahtarı
let saveSlot = null;
export function setSaveSlot(slot) { saveSlot = slot || null; }
export function loadSave() {
  let s = null;
  if (saveSlot) { try { s = saveSlot.read(); } catch (e) { s = null; } }
  else { try { s = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { s = null; } }
  if (!s || typeof s !== 'object') s = {};
  s.money = typeof s.money === 'number' ? s.money : 20000;
  s.name = s.name || ('Pilot' + Math.floor(100 + Math.random() * 900));
  s.ownedCars = s.ownedCars || {};
  if (!CARS.some(c => s.ownedCars[c.id])) s.ownedCars[CARS[0].id] = true;
  s.selected = s.selected && s.ownedCars[s.selected] && CARS.some(c => c.id === s.selected) ? s.selected : CARS.find(c => s.ownedCars[c.id]).id;
  s.cars = s.cars || {};
  for (const car of CARS) {
    const def = defaultCarSave(car);
    const cs = s.cars[car.id] || {};
    cs.parts = Object.assign({}, def.parts, cs.parts);
    cs.owned = Object.assign({}, def.owned, cs.owned);
    cs.tune = Object.assign({}, def.tune, cs.tune);
    cs.paint = Object.assign({}, def.paint, cs.paint);
    s.cars[car.id] = cs;
  }
  const fresh = !s.settings;
  s.settings = Object.assign({}, DEFAULT_SETTINGS, s.settings);
  const touchDev = typeof window !== 'undefined' && (('ontouchstart' in window) || navigator.maxTouchPoints > 0) && Math.min(screen.width, screen.height) < 900;
  if (fresh && touchDev) Object.assign(s.settings, { quality: 'mobile', resScale: 0.85, mirror: false, autoRes: true });
  // eski kayıtlar: telefonda 'orta' ağır geliyordu → bir kereliğine mobil profile geç
  if (!fresh && touchDev && !s.settings.perfV && (s.settings.quality === 'medium' || s.settings.quality === 'high' || s.settings.quality === 'ultra')) Object.assign(s.settings, { quality: 'mobile', resScale: Math.min(s.settings.resScale || 1, 0.85), mirror: false, autoRes: true });
  s.settings.perfV = 2;
  s.best = s.best || {};       // pist -> en iyi tur
  s.bestDrift = s.bestDrift || {};
  s.stats = Object.assign({ races: 0, wins: 0, driftTotal: 0, km: 0 }, s.stats);
  s.career = s.career || {};
  s.ach = s.ach || {};
  s.xp = typeof s.xp === 'number' ? s.xp : 0;
  return s;
}

export function writeSave(s) {
  if (saveSlot) { try { saveSlot.write(s); } catch (e) { /* */ } return; }
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch (e) { /* depolama yok */ }
}

// gizli araç kodu (yalnızca özeti saklanır)
function cyrb53(str, seed = 7) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
const SECRET = { phantom: 'o1o9oistxb' };
export function redeemCode(code) {
  const norm = String(code || '').replace(/İ/g, 'I').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const hsh = cyrb53('apex:' + norm);
  for (const id in SECRET) if (SECRET[id] === hsh) return id;
  return null;
}
export function carVisible(car, save) { return !car.exclusive || !!(save && save.ownedCars && save.ownedCars[car.id]); }
export function carById(id) { return CARS.find(c => c.id === id) || CARS[0]; }
export function trackById(id) { return TRACKS.find(t => t.id === id) || TRACKS[0]; }

// ------------------------------------------------------------
//  Parça + tuning'den fizik spesifikasyonu üret
// ------------------------------------------------------------
export function torqueShape(rpm, peak, red, ev) {
  if (ev) return rpm < peak ? 1 : Math.max(0.15, peak / rpm);
  if (rpm < peak) { const x = (peak - rpm) / peak; return Math.max(0.25, 1 - 0.75 * x * x); }
  const x = (rpm - peak) / Math.max(500, red - peak + 1400);
  return Math.max(0.2, 1 - 0.55 * x * x);
}

export function computeSpec(car, cs) {
  const P = cs.parts, T = cs.tune;
  const lv = (k) => PARTS[k].levels[P[k] || 0];
  const powerMult = lv('engine').power * lv('exhaust').power * lv('ecu').power;
  const redline = car.redline + lv('engine').rev + lv('ecu').rev + (P.ecu >= 2 ? (T.revLimit || 0) : 0);
  const hp = car.hp * powerMult;
  // tepe torku: max güç = hp olacak şekilde
  let maxShape = 0;
  for (let r = car.idle; r <= redline; r += 50) maxShape = Math.max(maxShape, torqueShape(r, car.peakRpm, redline, car.ev) * r);
  const peakTorque = hp * 745.7 / (maxShape * 2 * Math.PI / 60);

  const susp = P.suspension;
  const springF = (susp >= 1 ? T.springF : 46 + susp * 3) * 1000;
  const springR = (susp >= 1 ? T.springR : 43 + susp * 3) * 1000;
  const damperF = (susp >= 2 ? T.damperF : 3.6 + susp * 0.4) * 1000;
  const damperR = (susp >= 2 ? T.damperR : 3.4 + susp * 0.4) * 1000;
  const arbF = (susp >= 1 ? T.arbF : 11) * 1000;
  const arbR = (susp >= 1 ? T.arbR : 8) * 1000;
  const rideF = (susp >= 2 ? T.rideF : (susp === 1 ? -20 : 0)) / 1000;
  const rideR = (susp >= 2 ? T.rideR : (susp === 1 ? -20 : 0)) / 1000;
  const camberF = susp >= 2 ? T.camberF : -0.8;
  const camberR = susp >= 2 ? T.camberR : -0.5;
  const toeR = susp >= 3 ? T.toeR : 0.1;

  const tires = lv('tires');
  const gb = lv('gearbox');
  const spread = gb.tunable && P.gearbox >= 3 ? T.gearSpread : 1;
  const gears = car.gears.map((g, i) => {
    const mid = (car.gears.length - 1) / 2;
    return mid > 0 ? g * Math.pow(spread, (mid - i) / mid * 0.5) : g;
  });
  const diff = lv('diff');
  const lock = diff.tunable && T.diffLock != null ? T.diffLock / 100 : diff.lock;

  const aero = lv('aero');
  const wing = P.aero >= 2 ? T.wing / 100 : 0.5;
  const clA = (car.aeroBase != null ? car.aeroBase : 0.5) + aero.cl * (0.6 + wing * 0.8);
  const steer = (car.steer + lv('steering').add) * (T.steerLock / 100);

  const mass = car.mass - lv('weight').kg;
  const nitro = lv('nitro');
  const turbo = lv('turbo');

  return {
    carId: car.id, drive: car.drive, mass, hp, peakTorque, peakRpm: car.peakRpm, redline, idle: car.idle, cyl: car.cyl,
    wheelbase: car.wheelbase, track: car.track, wheelR: car.wheelR, tireW: car.tireW,
    frontWeight: car.frontWeight - lv('weight').kg * 0.00005, cgH: car.cgH,
    L: car.body.L, W: car.body.W, H: car.body.H,
    gears, final: (P.gearbox >= 2 && T.final) ? T.final : car.final, shiftTime: gb.shift,
    lock, awdRear: (T.awdSplit || 62) / 100,
    springF, springR, damperF, damperR, arbF, arbR, rideF, rideR, camberF, camberR, toeR,
    pressF: T.pressF, pressR: T.pressR,
    mu: tires.mu, tail: tires.tail, driftTire: tires.drift,
    brakeTorque: lv('brakes').torque * (P.brakes >= 2 ? T.brakePow / 100 : 1),
    brakeBias: (P.brakes >= 1 ? T.brakeBias : 64) / 100,
    hbTorque: 3200 * (T.hbPow / 100),
    clA, aeroBal: (P.aero >= 1 ? T.aeroBal : 40) / 100, cdA: 0.72 + aero.drag,
    steer, steerSpeed: T.steerSpeed / 100,
    boost: turbo.boost * (P.turbo >= 1 ? T.boost / 100 : 0), turboLag: turbo.lag,
    nitroCap: nitro.cap * (P.nitro >= 1 ? 2 - T.nitroPow / 100 : 1), nitroPow: nitro.pow * (P.nitro >= 1 ? T.nitroPow / 100 : 1),
    launchRpm: car.ev ? 0 : (P.ecu >= 2 ? T.launch : 3000),
    exhaustTone: lv('exhaust').tone, ev: !!car.ev, unlimited: !!car.unlimited,
  };
}

// Garaj istatistik çubukları için kaba performans puanları (0..1)
export function ratingOf(spec) {
  const pw = (spec.hp * (1 + spec.boost * 0.8)) / spec.mass; // hp/kg
  const top = estTopSpeed(spec);
  return {
    power: Math.min(1, pw / 0.75),
    speed: Math.min(1, (top - 150) / 230),
    grip: Math.min(1, (spec.mu - 0.85) / 0.6 + spec.clA * 0.08),
    accel: Math.min(1, pw / 0.7 * (spec.drive === 'AWD' ? 1.1 : 1)),
    brake: Math.min(1, spec.brakeTorque / 4600),
    top, pw,
  };
}

export function estTopSpeed(spec) {
  if (spec.unlimited) return 999;
  const g = spec.gears[spec.gears.length - 1] * spec.final;
  const vGear = spec.redline * 2 * Math.PI / 60 / g * spec.wheelR;
  const P = spec.hp * 745.7 * (1 + spec.boost * 0.7) * 0.9;
  const vDrag = Math.cbrt(P / (0.5 * 1.2 * (spec.cdA + spec.clA * 0.05)));
  return Math.min(vGear, vDrag) * 3.6;
}

// ------------------------------------------------------------
//  Kariyer
// ------------------------------------------------------------
// medal eşikleri: race -> sıralama [altın, gümüş, bronz]; drift -> puan; time -> ortalama hız (m/s)
export const CAREER = [
  {
    id: 't1', name: 'ÇAYLAK KUPASI', need: 0, desc: 'Sokaklardan piste ilk adım.',
    events: [
      { id: 'c1', name: 'Liman Isınması', mode: 'race', track: 'harbor', tod: 'sunset', weather: 'clear', laps: 2, opponents: 3, difficulty: 'easy', reward: 3000 },
      { id: 'c2', name: 'Orman Sprinti', mode: 'race', track: 'mountain', tod: 'day', weather: 'clear', laps: 1, opponents: 5, difficulty: 'easy', reward: 3500 },
      { id: 'c3', name: 'İlk Drift', mode: 'drift', track: 'drift', tod: 'day', weather: 'clear', time: 90, medals: [6000, 3500, 1500], reward: 3000 },
      { id: 'c29', name: 'Riviera Isınması', mode: 'race', track: 'monaco', tod: 'day', weather: 'clear', laps: 2, opponents: 3, difficulty: 'easy', reward: 3500 },
      { id: 'c25', name: 'Sakura Sprinti', mode: 'race', track: 'tokyo', tod: 'day', weather: 'clear', laps: 2, opponents: 3, difficulty: 'easy', reward: 3500 },
      { id: 'c4', name: 'Kanyon Turu', mode: 'time', track: 'desert', tod: 'day', weather: 'clear', laps: 2, medals: [36, 33, 29], reward: 3500 },
    ],
  },
  {
    id: 't2', name: 'AMATÖR SERİ', need: 6, desc: 'Rakipler sertleşiyor, hata payı azalıyor.',
    events: [
      { id: 'c5', name: 'Gece Liman GP', mode: 'race', track: 'harbor', tod: 'night', weather: 'clear', laps: 3, opponents: 5, difficulty: 'normal', reward: 6000 },
      { id: 'c6', name: 'Islak Çamlar', mode: 'race', track: 'mountain', tod: 'sunset', weather: 'rain', laps: 2, opponents: 5, difficulty: 'normal', reward: 6500 },
      { id: 'c7', name: 'Gün Batımı Drift', mode: 'drift', track: 'drift', tod: 'sunset', weather: 'clear', time: 120, medals: [14000, 9000, 4500], reward: 6000 },
      { id: 'c8', name: 'Liman Tur Rekoru', mode: 'time', track: 'harbor', tod: 'night', weather: 'clear', laps: 3, medals: [31, 28.5, 26], reward: 6000 },
      { id: 'c9', name: 'Kanyon Düellosu', mode: 'race', track: 'desert', tod: 'sunset', weather: 'clear', laps: 2, opponents: 1, difficulty: 'hard', reward: 7000 },
      { id: 'c30', name: 'Liman Tur Rekoru II', mode: 'time', track: 'monaco', tod: 'sunset', weather: 'clear', laps: 3, medals: [27, 24.5, 22], reward: 6500 },
      { id: 'c26', name: 'Tokyo Gece Kupası', mode: 'race', track: 'tokyo', tod: 'night', weather: 'clear', laps: 3, opponents: 5, difficulty: 'normal', reward: 7000 },
      { id: 'c19', name: 'Neon Gecesi', mode: 'race', track: 'neon', tod: 'night', weather: 'clear', laps: 2, opponents: 5, difficulty: 'normal', reward: 6500 },
      { id: 'c20', name: 'Karlı Sprint', mode: 'race', track: 'alpine', tod: 'day', weather: 'clear', laps: 1, opponents: 5, difficulty: 'normal', reward: 6000 },
    ],
  },
  {
    id: 't3', name: 'PRO ŞAMPİYONASI', need: 15, desc: 'Gerçek pilotlar burada. Garajını hazırla.',
    events: [
      { id: 'c10', name: 'Fırtına Gecesi', mode: 'race', track: 'harbor', tod: 'night', weather: 'rain', laps: 3, opponents: 7, difficulty: 'hard', reward: 12000 },
      { id: 'c11', name: 'Çam Ormanı 500', mode: 'race', track: 'mountain', tod: 'day', weather: 'clear', laps: 5, opponents: 7, difficulty: 'hard', reward: 14000 },
      { id: 'c12', name: 'Drift Ustası', mode: 'drift', track: 'harbor', tod: 'night', weather: 'clear', time: 120, medals: [22000, 14000, 7000], reward: 11000 },
      { id: 'c13', name: 'Islak Arena', mode: 'drift', track: 'drift', tod: 'night', weather: 'rain', time: 120, medals: [18000, 11000, 5500], reward: 11000 },
      { id: 'c14', name: 'Kanyon Uçuşu', mode: 'time', track: 'desert', tod: 'sunset', weather: 'clear', laps: 3, medals: [41, 38, 35], reward: 12000 },
      { id: 'c31', name: 'Gece Monaco', mode: 'race', track: 'monaco', tod: 'night', weather: 'clear', laps: 3, opponents: 7, difficulty: 'hard', reward: 15000 },
      { id: 'c27', name: 'Yağmurlu Shibuya', mode: 'race', track: 'tokyo', tod: 'sunset', weather: 'rain', laps: 3, opponents: 7, difficulty: 'hard', reward: 14000 },
      { id: 'c21', name: 'Kar Fırtınası', mode: 'race', track: 'alpine', tod: 'sunset', weather: 'rain', laps: 3, opponents: 7, difficulty: 'hard', reward: 14000 },
      { id: 'c22', name: 'Neon Drift Gecesi', mode: 'drift', track: 'neon', tod: 'night', weather: 'rain', time: 120, medals: [20000, 13000, 6500], reward: 12000 },
    ],
  },
  {
    id: 't4', name: 'EFSANELER LİGİ', need: 26, desc: 'Sadece en iyiler. Efsane zorlukta yapay zekâ.',
    events: [
      { id: 'c15', name: 'Gece Maratonu', mode: 'race', track: 'harbor', tod: 'night', weather: 'clear', laps: 8, opponents: 7, difficulty: 'legend', reward: 30000 },
      { id: 'c16', name: 'Yağmur Kralı', mode: 'race', track: 'mountain', tod: 'night', weather: 'rain', laps: 3, opponents: 7, difficulty: 'legend', reward: 26000 },
      { id: 'c17', name: 'Kanyon Grand Prix', mode: 'race', track: 'desert', tod: 'day', weather: 'clear', laps: 5, opponents: 7, difficulty: 'legend', reward: 28000 },
      { id: 'c18', name: 'Drift Efsanesi', mode: 'drift', track: 'drift', tod: 'sunset', weather: 'clear', time: 150, medals: [32000, 22000, 12000], reward: 25000 },
      { id: 'c32', name: 'Riviera Grand Prix', mode: 'race', track: 'monaco', tod: 'day', weather: 'clear', laps: 5, opponents: 7, difficulty: 'legend', reward: 34000 },
      { id: 'c28', name: 'Tokyo Grand Prix', mode: 'race', track: 'tokyo', tod: 'sunset', weather: 'clear', laps: 5, opponents: 7, difficulty: 'legend', reward: 32000 },
      { id: 'c23', name: 'Neon Grand Prix', mode: 'race', track: 'neon', tod: 'night', weather: 'clear', laps: 5, opponents: 7, difficulty: 'legend', reward: 30000 },
      { id: 'c24', name: 'Buz Kraliçesi', mode: 'time', track: 'alpine', tod: 'day', weather: 'clear', laps: 3, medals: [38, 35, 32], reward: 24000 },
    ],
  },
];
export function careerEvent(id) { for (const t of CAREER) for (const e of t.events) if (e.id === id) return { ...e, tier: t }; return null; }
export function medalCount(save) { return Object.values(save.career || {}).reduce((a, m) => a + (m ? 4 - m : 0), 0); }
export function levelOf(xp) { let lvl = 1, need = 1000, x = xp; while (x >= need) { x -= need; lvl++; need = Math.round(need * 1.25); } return { lvl, cur: x, need }; }
export const MEDAL = { 1: { n: 'ALTIN', c: '#ffc94a' }, 2: { n: 'GÜMÜŞ', c: '#cfd6e0' }, 3: { n: 'BRONZ', c: '#d08a4a' } };

export const TUNE_PRESETS = {
  drift: { n: 'DRIFT', v: { springF: 70, springR: 55, damperF: 5, damperR: 4.2, rideF: -40, rideR: -35, arbF: 26, arbR: 8, camberF: -4.5, camberR: -0.8, toeR: -0.1, pressF: 32, pressR: 38, brakeBias: 60, diffLock: 100, awdSplit: 88, steerLock: 100, steerSpeed: 130, wing: 20, aeroBal: 45, hbPow: 160 } },
  grip: { n: 'GRIP', v: { springF: 82, springR: 76, damperF: 6.2, damperR: 5.6, rideF: -50, rideR: -45, arbF: 22, arbR: 19, camberF: -2.8, camberR: -2.0, toeR: 0.2, pressF: 30, pressR: 30, brakeBias: 63, diffLock: 45, awdSplit: 55, steerLock: 95, steerSpeed: 100, wing: 85, aeroBal: 42, hbPow: 100 } },
  speed: { n: 'YÜKSEK HIZ', v: { springF: 62, springR: 60, damperF: 4.6, damperR: 4.5, rideF: -60, rideR: -55, arbF: 15, arbR: 12, camberF: -1.0, camberR: -0.5, toeR: 0.05, pressF: 36, pressR: 36, brakeBias: 64, diffLock: 40, awdSplit: 60, steerLock: 90, steerSpeed: 95, wing: 0, aeroBal: 35, hbPow: 100, finalMul: 0.9 } },
};

export const ACHIEVEMENTS = [
  { id: 'first_win', n: 'İlk Zafer', d: 'Bir yarışı birinci bitir', r: 3000 },
  { id: 'podium', n: 'Podyum', d: 'Bir yarışı ilk 3\'te bitir', r: 1500 },
  { id: 'legend_win', n: 'Efsane', d: 'Efsane zorlukta bir yarış kazan', r: 15000 },
  { id: 'rain_win', n: 'Yağmur Adamı', d: 'Yağmurlu bir yarış kazan', r: 5000 },
  { id: 'night', n: 'Gece Sürücüsü', d: 'Bir gece yarışını tamamla', r: 1500 },
  { id: 'drift_5k', n: 'Yan Yan', d: 'Tek driftte 5.000 puan', r: 2500 },
  { id: 'drift_25k', n: 'Duman Makinesi', d: 'Bir oturumda 25.000 drift puanı', r: 6000 },
  { id: 'speed_250', n: 'Çeyrek Bin', d: '250 km/s hıza ulaş', r: 2000 },
  { id: 'speed_300', n: 'Üç Yüz', d: '300 km/s hıza ulaş', r: 6000 },
  { id: 'clean_lap', n: 'Temiz Tur', d: 'Duvara değmeden bir tur tamamla', r: 2000 },
  { id: 'nitro', n: 'Basınçlı Gaz', d: 'Nitroyu ilk kez kullan', r: 500 },
  { id: 'gold', n: 'Altın Çocuk', d: 'Kariyerde ilk altın madalyanı al', r: 3000 },
  { id: 'tuner', n: 'Tuner', d: 'Bir aracına yarış seviyesi parça tak', r: 1500 },
  { id: 'collector', n: 'Koleksiyoncu', d: '3 araca sahip ol', r: 5000 },
  { id: 'all_cars', n: 'Tam Garaj', d: 'Tüm araçlara sahip ol', r: 25000 },
  { id: 'director', n: 'Yönetmen', d: 'Bir yarışın tekrarını izle', r: 500 },
];

// gerçek model ölçülerini fizik verisine uygula (yüklemeden sonra)
export function applyKitDims(car, kit) {
  if (!kit) return;
  const sc = car.wheelbase / kit.wheelbase;
  car.track = +(kit.track * sc).toFixed(3);
  car.wheelR = +(kit.wheelR * sc).toFixed(3);
  car.tireW = +(kit.tireW * sc).toFixed(3);
  car.body.L = +(kit.length * sc).toFixed(3);
  car.body.W = +(kit.width * sc).toFixed(3);
  car.body.H = +(kit.height * sc).toFixed(3);
  car.kitScale = sc;
}
