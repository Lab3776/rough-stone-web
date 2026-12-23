// ============================================================================
// Sprite Atlas Metadata — Exact measured crop rects from:
// assets/reference/sprite-sheet.webp (320x1976 RGBA, 13 rows x 2 columns)
// Measured pixel-accurately via inspect-sprites.mjs.
// ============================================================================

export const SPRITE_SHEET_PATH = './assets/reference/sprite-sheet.webp';

// Each entry maps to exact bounding boxes [front/primary, back/alt] in sprite-sheet.webp
export const SPRITE_RECTS = {
  // 10 Generals (Rows 0..9)
  silver_knight: {
    label: '銀髪騎士',
    front: { x: 26, y: 8, w: 108, h: 140 },
    alt: { x: 193, y: 8, w: 93, h: 140 },
    back: { x: 194, y: 160, w: 92, h: 140 },
  },
  viking_axe: {
    label: '角兜の斧戦士',
    front: { x: 18, y: 160, w: 123, h: 140 },
    alt: { x: 18, y: 160, w: 123, h: 140 },
    back: { x: 18, y: 160, w: 123, h: 140 },
  },
  blonde_lancer: {
    label: '白銀の女槍将',
    front: { x: 28, y: 312, w: 104, h: 140 },
    alt: { x: 28, y: 312, w: 104, h: 140 },
    back: { x: 196, y: 312, w: 88, h: 140 },
  },
  green_archer: {
    label: '翠フードの弓将',
    front: { x: 33, y: 464, w: 93, h: 140 },
    alt: { x: 33, y: 464, w: 93, h: 140 },
    back: { x: 198, y: 464, w: 83, h: 140 },
  },
  purple_mage: {
    label: '紫衣の魔導将',
    front: { x: 188, y: 616, w: 104, h: 140 },
    alt: { x: 35, y: 616, w: 89, h: 140 },
    back: { x: 35, y: 616, w: 89, h: 140 },
  },
  fan_tactician: {
    label: '紅白の軍師',
    front: { x: 195, y: 768, w: 90, h: 140 },
    alt: { x: 195, y: 768, w: 90, h: 140 },
    back: { x: 195, y: 768, w: 90, h: 140 },
  },
  dark_knight: {
    label: '黒鎧の覇王',
    front: { x: 29, y: 920, w: 102, h: 140 },
    alt: { x: 29, y: 920, w: 102, h: 140 },
    back: { x: 194, y: 920, w: 91, h: 140 },
  },
  dwarf_berserker: {
    label: '双斧の猛将',
    front: { x: 24, y: 1072, w: 112, h: 140 },
    alt: { x: 191, y: 1072, w: 97, h: 140 },
    back: { x: 191, y: 1072, w: 97, h: 140 },
  },
  valkyrie_spear: {
    label: '翼兜の戦乙女',
    front: { x: 28, y: 1224, w: 103, h: 140 },
    alt: { x: 196, y: 1224, w: 87, h: 140 },
    back: { x: 196, y: 1224, w: 87, h: 140 },
  },
  white_cleric: {
    label: '白衣の聖女',
    front: { x: 189, y: 1376, w: 101, h: 140 },
    alt: { x: 36, y: 1376, w: 87, h: 140 },
    back: { x: 36, y: 1376, w: 87, h: 140 },
  },

  // 3 Soldier Types (Rows 10..12)
  soldier_archer: {
    label: '弓兵',
    front: { x: 35, y: 1528, w: 89, h: 140 },
    alt: { x: 35, y: 1528, w: 89, h: 140 },
    back: { x: 190, y: 1528, w: 100, h: 140 },
  },
  soldier_spear: {
    label: '槍兵',
    front: { x: 31, y: 1680, w: 97, h: 140 },
    alt: { x: 193, y: 1680, w: 93, h: 140 },
    back: { x: 193, y: 1680, w: 93, h: 140 },
  },
  soldier_cavalry: {
    label: '騎馬兵',
    front: { x: 32, y: 1832, w: 95, h: 140 },
    alt: { x: 188, y: 1832, w: 104, h: 140 },
    back: { x: 188, y: 1832, w: 104, h: 140 },
  },
};
