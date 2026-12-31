/*
 * What the built-in themes are furnished with, for any theme to use (docs/features/habitat-baking).
 * These are parts, not files: a theme names one, and it is written out before the theme is drawn.
 */
import { FARM_THEME } from './habitat-farm'
import { OFFICE_THEME } from './habitat-office'
import { WASHITSU_THEME } from './habitat-washitsu'
import type { BUILTIN_THEMES } from './habitat'
import type { HabitatTheme, ThemeMaterial } from './habitat-theme'

type Builtin = (typeof BUILTIN_THEMES)[number]
export const BUILTIN: Record<Builtin, HabitatTheme> = { farm: FARM_THEME, office: OFFICE_THEME, washitsu: WASHITSU_THEME }

/** Walls, floors and scenery that fit only their own theme are left out. */
export const ASSET_LABELS: Record<Builtin, Record<string, string>> = {
  farm: {
    barn: '穀倉', silo: '筒倉', hayBale: '方形乾草捆', roundBale: '圓形乾草捆', hayPile: '乾草堆', strawBed: '稻草床', fence: '木圍籬', post: '木樁',
    appleTree: '蘋果樹', oak: '橡樹', bush: '灌木', tuft: '草叢', daisies: '雛菊', poppies: '罌粟花', tulips: '鬱金香', sunflower: '向日葵', lavender: '薰衣草',
    rock: '石頭', reeds: '蘆葦', dock: '碼頭', lilies: '睡蓮', well: '水井', bedCabbage: '高麗菜圃', bedPumpkin: '南瓜圃', bedCorn: '玉米圃', scarecrow: '稻草人',
    wagon: '木推車', coop: '雞舍', beehive: '蜂箱', basket: '提籃', eggNest: '蛋窩', crate: '木箱', milkCan: '牛奶桶', lantern: '提燈', signpost: '指示牌',
    toolbox: '工具箱', bookStump: '樹樁書桌', easel: '畫架', picnic: '野餐墊', washing: '曬衣繩', ladder: '梯子', rodStand: '釣竿架',
  },
  office: {
    stringLights: '燈串', planter: '長花槽', pendant: '吊燈', desk: '辦公桌', standingDesk: '升降桌', divider: '桌上隔板', officeChair: '辦公椅', woodChair: '木椅',
    monitor: '螢幕', wideMonitor: '寬螢幕', keyboard: '鍵盤', laptop: '筆記型電腦', mug: '馬克杯', deskLamp: '檯燈', bookStack: '書堆', papers: '文件', succulent: '多肉植物',
    tablet: '平板', bookcase: '書櫃', whiteboard: '白板', poster: '海報', clock: '時鐘', sideboard: '邊櫃', kitchen: '茶水檯', sofa: '沙發', armchair: '單人沙發',
    coffeeTable: '茶几', lapTable: '小桌', rug: '地毯', roundRug: '圓地毯', pouf: '坐墊凳', poufGreen: '綠色坐墊凳', gameTable: '遊戲桌', neon: '霓虹燈', floorLamp: '立燈',
    sideTable: '小邊桌', roundTable: '圓桌', windowBench: '窗邊長椅', daybed: '躺椅', figTree: '琴葉榕', snakePlant: '虎尾蘭', floorPlant: '大型盆栽', bin: '垃圾桶', hedge: '樹籬',
  },
  washitsu: {
    shoji: '紙拉門', ikebana: '插花', chigaidana: '違棚', tansu: '桐木櫃', fern: '蕨類盆栽', kotatsu: '暖桌', zabutonRed: '紅色座墊', zabutonBlue: '藍色座墊', zabutonGreen: '綠色座墊',
    futonBlue: '藍色被褥', futonRose: '玫瑰色被褥', futonStack: '疊好的被褥', lowDesk: '矮桌', laptop: '筆記型電腦', calligraphy: '書法用具', scrolls: '卷軸', hearth: '圍爐',
    teaTray: '茶具', flowerTray: '花藝托盤', andon: '行燈', paperMoon: '紙燈籠', windBell: '風鈴', blind: '竹簾', basket: '竹籃', rockTall: '高景石', rockLow: '矮景石',
    stepStone: '踏腳石', stoneLantern: '石燈籠', basin: '手水缽', bambooFence: '竹籬', bambooGrove: '竹叢', maple: '楓樹', gardenPine: '庭園松', azalea: '杜鵑', shrub: '修剪灌木',
    iris: '鳶尾花', pondStone: '池邊石', rake: '耙子', feedBowl: '飼料碗',
  },
}

export interface BuiltinAsset { name: string; label: string; theme: Builtin }

export const BUILTIN_ASSETS: readonly BuiltinAsset[] = (Object.keys(ASSET_LABELS) as Builtin[])
  .flatMap((theme) => Object.entries(ASSET_LABELS[theme]).map(([key, label]) => ({ name: `${theme}.${key}`, label, theme })))

const KNOWN = new Set(BUILTIN_ASSETS.map((a) => a.name))
export const isBuiltinAsset = (name: string): boolean => KNOWN.has(name)

/** The theme with every built-in thing it names written out, together with what that is made of. */
export function withBuiltinAssets(theme: HabitatTheme): HabitatTheme {
  if (!Object.values(theme.objects).some((o) => o.asset && KNOWN.has(o.asset))) return theme
  const materials: Record<string, ThemeMaterial> = { ...theme.materials }
  const objects = Object.fromEntries(Object.entries(theme.objects).map(([name, { asset, ...own }]) => {
    if (!asset || !KNOWN.has(asset)) return [name, theme.objects[name]]
    const [from, key] = asset.split('.') as [Builtin, string], source = BUILTIN[from], thing = source.objects[key]
    const parts = thing.parts!.map((part) => {
      if (part.material === 'accent') return part
      // No name of the theme's own has a dot in it, so these never meet.
      const material = `${from}.${part.material}`
      materials[material] = source.materials[part.material]
      return { ...part, material }
    })
    return [name, { ...thing, ...own, parts }]
  }))
  return { ...theme, materials, objects }
}

/** Every name of the library a theme uses. */
export const assetsOf = (theme: HabitatTheme): string[] => [...new Set(Object.values(theme.objects).flatMap((o) => (o.asset ? [o.asset] : [])))]
