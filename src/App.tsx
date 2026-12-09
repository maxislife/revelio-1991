import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowUp,
  Award,
  BookOpen,
  Castle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Compass,
  Download,
  Flame,
  GripVertical,
  Lock,
  Mail,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  Sparkles,
  Timer,
  Trash2,
  Upload,
  User,
  Wand2,
  X,
} from 'lucide-react';
import {
  db,
  type ActiveTimerSession,
  type ActivityLog,
  type GalleonTransaction,
  type HogsmeadeWish,
  type LifePillar,
  type TaskDefinition,
} from './db/schema';
import {
  exportBackupToJsonFile,
  importBackupFromJsonText,
  initializeSeedDataIfNeeded,
} from './db/seed';
import {
  calculateGalleonBalance,
  calculateNonResetStats,
  calculateRolling7DayWindow,
  getRemainingSeconds,
  toLocalDateKey,
} from './domain/statsEngine';

type BottomTab = 'today' | 'guide' | 'castle' | 'profile';
type GuideSubTab = 'projects' | 'sisyphus' | 'languages';
type CastleSubTab = 'story' | 'room' | 'hogsmeade';
type CreateModalTab = 'task' | 'project' | 'wish';
type TaskSectionGroup = 'main_slice' | 'daily_homework' | 'side_quest';

interface MainProjectSlice {
  id: string;
  title: string;
  difficulty: 5 | 15 | 30;
  minutes: number;
  completed: boolean;
}

interface MainProject {
  id: string;
  title: string;
  pillar: LifePillar;
  subtitle: string;
  slices: MainProjectSlice[];
}

interface SisyphusCounterItem {
  id: string;
  title: string;
  unit: string;
  pillar: LifePillar;
  totalCount: number;
  tierTitles: [string, string, string, string, string, string];
}

interface LanguageStele {
  id: string;
  lang: string;
  code: string;
  levelLabel: string;
  sessionsCompleted: number;
  recentNote: string;
}

interface SixStageStele {
  id: string;
  pillar: LifePillar;
  title: string;
  subtitle: string;
  stage: number;
  stageGoals: [string, string, string, string, string, string];
}

interface EditingTarget {
  kind: 'db_task' | 'project_slice';
  id: string;
  projectId?: string;
  title: string;
  sectionGroup: TaskSectionGroup;
  pillar: LifePillar;
  difficulty: 5 | 15 | 30;
  minutes: number;
  unlockAfterTaskId: string;
  isCompleted: boolean;
}

interface StoryMilestone {
  step: number;
  year: number;
  yearTitle: string;
  title: string;
  requiredPoints: number;
  dateAndPlace: string;
  note?: string;
}

const STAGE_NAMES = ['未启程', '青铜', '白银', '黄金', '秘银', '贤者', '传奇'];

/** 消除 JS 浮点数精度误差（保留最多 1 位小数，整数直接返回整数） */
function formatNum(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

/**
 * 精简版经验与奖励计算公式：
 * - 基准锚点：1 分钟 + 简单难度(5) = 1 XP
 * - 时间基础单位：前 30 分钟每分钟 1 单位；超过 30 分钟的长耐力耐力段（如 150m Zone 2）每分钟 0.5 单位
 * - 难度倍率：简单(5) × 1；中等(15) × 1.5；高难度(30) × 2
 */
function calculateTaskReward(difficulty: 5 | 15 | 30, minutes: number): number {
  const safeMinutes = Math.max(1, Math.round(minutes));
  const timeUnits =
    safeMinutes <= 30 ? safeMinutes : 30 + (safeMinutes - 30) * 0.5;
  const multiplier = difficulty === 30 ? 2 : difficulty === 15 ? 1.5 : 1;
  return round1(timeUnits * multiplier);
}

/**
 * 七语石碑倍增晋级计算器：5 -> 10 -> 20 -> 40 -> 80 ...
 */
function calculateLanguageSteleLevel(totalSlices: number): {
  level: number;
  currentInLevel: number;
  targetForLevel: number;
  percentage: number;
} {
  let level = 1;
  let target = 5;
  let remaining = Math.max(0, totalSlices);

  while (remaining >= target) {
    remaining -= target;
    level += 1;
    target *= 2;
  }

  const percentage = Math.min(100, Math.round((remaining / target) * 100));
  return {
    level,
    currentInLevel: remaining,
    targetForLevel: target,
    percentage,
  };
}

/**
 * 西西弗斯百次等阶计算器（每 100 个解锁一阶称号，最高 6 阶传奇）
 */
function calculateSisyphusTier(totalCount: number): {
  tierIndex: number;
  tierName: string;
  progressInHundred: number;
  nextMilestone: number;
} {
  const tierIndex = Math.min(6, Math.floor(Math.max(0, totalCount) / 100));
  const progressInHundred = tierIndex >= 6 ? 100 : totalCount % 100;
  const nextMilestone = tierIndex >= 6 ? 600 : (tierIndex + 1) * 100;
  return {
    tierIndex,
    tierName: STAGE_NAMES[tierIndex],
    progressInHundred,
    nextMilestone,
  };
}

const PILLAR_CONFIG: Record<
  LifePillar,
  {
    shortName: string;
    fullName: string;
    charBadge: string;
    tagStyle: string;
    barColor: string;
  }
> = {
  athletics: {
    shortName: '体魄',
    fullName: '魁地奇与体魄学',
    charBadge: '魁',
    tagStyle: 'bg-amber-950/80 text-amber-300 border-amber-700/50',
    barColor: 'from-amber-600 to-yellow-400',
  },
  languages: {
    shortName: '魔文',
    fullName: '古代魔文与七语',
    charBadge: '文',
    tagStyle: 'bg-sky-950/80 text-sky-300 border-sky-700/50',
    barColor: 'from-sky-500 to-cyan-300',
  },
  finance: {
    shortName: '炼金',
    fullName: '变形术与金融炼金',
    charBadge: '炼',
    tagStyle: 'bg-orange-950/80 text-orange-300 border-orange-700/50',
    barColor: 'from-amber-500 to-yellow-300',
  },
  wellness: {
    shortName: '养护',
    fullName: '草药与魔药养护',
    charBadge: '养',
    tagStyle: 'bg-emerald-950/80 text-emerald-300 border-emerald-700/50',
    barColor: 'from-emerald-500 to-teal-300',
  },
  arts_crafts: {
    shortName: '艺术',
    fullName: '符咒手作与艺术',
    charBadge: '艺',
    tagStyle: 'bg-purple-950/80 text-purple-300 border-purple-700/50',
    barColor: 'from-purple-500 to-pink-300',
  },
};

const INITIAL_PROJECTS: MainProject[] = [
  {
    id: 'proj-finance-model',
    title: '金融估值建模体系',
    pillar: 'finance',
    subtitle: '从第一行假设开始，每次只需启动 5 分钟。',
    slices: [
      {
        id: 'sl-1',
        title: '打开模型，只填第一行营收假设',
        difficulty: 15,
        minutes: 5,
        completed: false,
      },
      {
        id: 'sl-2',
        title: '把行业数据贴进第二张表',
        difficulty: 15,
        minutes: 5,
        completed: false,
      },
    ],
  },
  {
    id: 'proj-triathlon-703',
    title: '铁人三项 70.3 备赛',
    pillar: 'athletics',
    subtitle: '从 5 分钟微启动到 150 分钟 Zone 2 有氧耐力长训。',
    slices: [
      {
        id: 'sl-3',
        title: '穿上跑鞋，走到楼下门口',
        difficulty: 5,
        minutes: 5,
        completed: false,
      },
      {
        id: 'sl-4',
        title: 'Zone 2 有氧耐力骑行/慢跑长训（150分钟）',
        difficulty: 30,
        minutes: 150,
        completed: false,
      },
      {
        id: 'sl-5',
        title: '记录今天的心率与体感',
        difficulty: 5,
        minutes: 5,
        completed: false,
      },
    ],
  },
];

const INITIAL_SISYPHUS_ITEMS: SisyphusCounterItem[] = [
  {
    id: 'sis-pushup',
    title: '标准俯卧撑',
    unit: '个',
    pillar: 'athletics',
    totalCount: 0,
    tierTitles: [
      '推地学徒',
      '磐石双臂',
      '铁胸骑士',
      '重力驯服者',
      '千钧苦行僧',
      '不朽巨神兵',
    ],
  },
  {
    id: 'sis-pullup',
    title: '引体向上 / 离心引体',
    unit: '个',
    pillar: 'athletics',
    totalCount: 0,
    tierTitles: [
      '悬杠新兵',
      '凌空攀登者',
      '背阔之翼',
      '天际引体者',
      '御风行者',
      '苍穹主宰',
    ],
  },
  {
    id: 'sis-squat',
    title: '徒手深蹲 / 保加利亚蹲',
    unit: '个',
    pillar: 'athletics',
    totalCount: 0,
    tierTitles: [
      '扎根行者',
      '稳固基石',
      '钢铁下盘',
      '山岳行者',
      '大地之子',
      '泰坦支柱',
    ],
  },
  {
    id: 'sis-legraise',
    title: '悬挂举腿',
    unit: '个',
    pillar: 'athletics',
    totalCount: 0,
    tierTitles: [
      '核心唤醒者',
      '收腹学徒',
      '铁腹卫士',
      '悬空折刀手',
      '核心宗师',
      '绝对掌控者',
    ],
  },
  {
    id: 'sis-vocab',
    title: '外语生词与句型造句',
    unit: '句',
    pillar: 'languages',
    totalCount: 0,
    tierTitles: [
      '音节拾荒者',
      '词根学徒',
      '语感编织者',
      '多语漫游者',
      '魔文破译师',
      '巴别塔守望者',
    ],
  },
];

const INITIAL_LANGUAGES: LanguageStele[] = [
  {
    id: 'lang-yue',
    lang: '粤语 Cantonese',
    code: '粤',
    levelLabel: 'FSI 句型跟读 + 港剧原声切片',
    sessionsCompleted: 0,
    recentNote: '每完成 1 个切片推进当前晋级进度',
  },
  {
    id: 'lang-kor',
    lang: '韩语 Korean',
    code: '韩',
    levelLabel: '延世第一册 · TOPIK I 语法句型',
    sessionsCompleted: 0,
    recentNote: '每日微启动听写与跟读',
  },
  {
    id: 'lang-eng',
    lang: '英语 English',
    code: '英',
    levelLabel: '金融研报与原版文学阅读',
    sessionsCompleted: 0,
    recentNote: '专业领域沉浸式输入',
  },
  {
    id: 'lang-jpn',
    lang: '日语 Japanese',
    code: '日',
    levelLabel: '日常听力与清酒文化词汇',
    sessionsCompleted: 0,
    recentNote: '基础语感积累',
  },
  {
    id: 'lang-fra',
    lang: '法语 French',
    code: '法',
    levelLabel: '语音联诵与基础词根',
    sessionsCompleted: 0,
    recentNote: '基础对话切片',
  },
  {
    id: 'lang-spa',
    lang: '西班牙语 Spanish',
    code: '西',
    levelLabel: '大舌音与高频动词变位',
    sessionsCompleted: 0,
    recentNote: '旅行与日常表达',
  },
  {
    id: 'lang-zho',
    lang: '古典汉语 Classical',
    code: '汉',
    levelLabel: '庄子、道德经与唐宋诗词研读',
    sessionsCompleted: 0,
    recentNote: '经典文本精读',
  },
];

const INITIAL_STELES: SixStageStele[] = [
  {
    id: 'stele-pullup',
    pillar: 'athletics',
    title: '苍穹引体',
    subtitle: '引体向上阶梯碑',
    stage: 0,
    stageGoals: [
      '死悬 60 秒 + 肩胛激活 10 次',
      '离心慢放 5 次 × 3 组（每次下落 4 秒）',
      '弹力带辅助标准引体向上 5 个',
      '无辅助标准正手引体向上 1 个',
      '无辅助连续标准引体向上 5 个',
      '无辅助连续标准引体向上 10 个',
    ],
  },
  {
    id: 'stele-pushup',
    pillar: 'athletics',
    title: '磐石之躯',
    subtitle: '俯卧撑阶梯碑',
    stage: 0,
    stageGoals: [
      '标准高位或跪姿俯卧撑 15 个',
      '标准地面俯卧撑 5 个（核心绷紧不塌腰）',
      '标准地面俯卧撑连续 12 个',
      '标准地面俯卧撑连续 20 个',
      '标准地面俯卧撑连续 30 个',
      '单组 40 个标准俯卧撑或进阶爆发俯卧撑',
    ],
  },
  {
    id: 'stele-skating',
    pillar: 'athletics',
    title: '冰面华尔兹',
    subtitle: '花样滑冰技术碑',
    stage: 0,
    stageGoals: [
      '学会前后葫芦步（Swizzles）与安全跌倒起身',
      '掌握前后 C 步与双足流畅蛇形滑行',
      '完成稳定单脚滑行（左右脚各保持 3 秒以上）',
      '流畅完成前压步（Forward Crossovers）绕圈',
      '完成后压步与基础双足/单足旋转（Spin）',
      '独立完成整套带跳跃与压步衔接的冰上组合',
    ],
  },
  {
    id: 'stele-5k',
    pillar: 'athletics',
    title: '极速金色飞贼',
    subtitle: '5 公里 PB 碑',
    stage: 0,
    stageGoals: [
      '5 公里跑进 35 分钟',
      '5 公里跑进 32 分钟',
      '5 公里跑进 29 分钟',
      '5 公里跑进 26 分钟',
      '5 公里跑进 24 分钟',
      '5 公里跑进 20 分钟大关',
    ],
  },
  {
    id: 'stele-tri',
    pillar: 'athletics',
    title: '三栖御风者',
    subtitle: '铁人三项竞技碑',
    stage: 0,
    stageGoals: [
      '完成一次标铁（Olympic 51.5km）完赛',
      '完成一次 Ironman 70.3（7 小时内完赛）',
      'Ironman 70.3 刷新个人最佳（6 小时 30 分内）',
      'Ironman 70.3 突破 6 小时大关',
      '完成 Challenge 世锦赛半程大铁完赛',
      '冲击大铁 Ironman 140.6 终极徽章',
    ],
  },
  {
    id: 'stele-lang',
    pillar: 'languages',
    title: '罗塞塔魔文碑',
    subtitle: '七门语言累计碑',
    stage: 0,
    stageGoals: [
      '累计完成 30 个语言微启动切片',
      '累计完成 80 个语言切片 · 完成延世韩语第一册',
      '累计完成 150 个语言切片 · 粤语日常无障碍对话',
      '累计完成 250 个语言切片 · 通过 TOPIK I 级考核',
      '累计完成 400 个语言切片 · 掌握三门外语基础阅读',
      '累计完成 600 个语言切片 · 七语石碑全线点亮',
    ],
  },
  {
    id: 'stele-wellness',
    pillar: 'wellness',
    title: '不熄魔药坩埚',
    subtitle: '作息与护肤永不归零碑',
    stage: 0,
    stageGoals: [
      '累计完成 21 次晨晚护肤与规律作息',
      '累计完成 50 次早睡与极简护肤养护',
      '累计完成 100 次睡前远离屏幕阅读仪式',
      '累计完成 180 次全周期作息节律记录',
      '累计完成 270 次身心养护不熄火打卡',
      '累计完成 365 次年度魔药大师级养护',
    ],
  },
  {
    id: 'stele-craft',
    pillar: 'arts_crafts',
    title: '像素炼金术士',
    subtitle: 'MARD 拼豆与绘画手作碑',
    stage: 0,
    stageGoals: [
      '完成一幅自定义图纸拼豆或速写作品',
      '完成 3 幅高精度 2.6mm MARD 拼豆作品',
      '完成原创体育 IP 角色三视图设定稿',
      '累计完成 10 件绘画或手工独立作品',
      '创作一套完整主题系列像素画与手账集',
      '举办个人专属线上魔法手作作品展',
    ],
  },
];

/** 哈利波特电影一至七年级完整剧情（每年 7 幕，共 49 个剧情章节） */
const FULL_SEVEN_YEARS_STORY: StoryMilestone[] = [
  // ==================== 一年级：魔法石（7 幕） ====================
  {
    step: 1,
    year: 1,
    yearTitle: '一年级 · 魔法石',
    title: '女贞路猫头鹰信雨与海格破门',
    requiredPoints: 0,
    dateAndPlace: '1991年7月31日 · 礁石小屋',
    note: '来自斯普劳特院长的欢迎信',
  },
  {
    step: 2,
    year: 1,
    yearTitle: '一年级 · 魔法石',
    title: '破釜酒吧后墙与奥利凡德魔杖挑选',
    requiredPoints: 5,
    dateAndPlace: '1991年8月 · 对角巷',
  },
  {
    step: 3,
    year: 1,
    yearTitle: '一年级 · 魔法石',
    title: '九又四分之三站台与大礼堂分院仪式',
    requiredPoints: 12,
    dateAndPlace: '1991年9月1日 · 霍格沃茨大礼堂',
  },
  {
    step: 4,
    year: 1,
    yearTitle: '一年级 · 魔法石',
    title: '飞行课夺回记忆球与万圣节巨怪',
    requiredPoints: 20,
    dateAndPlace: '1991年10月31日 · 二楼女盥洗室',
  },
  {
    step: 5,
    year: 1,
    yearTitle: '一年级 · 魔法石',
    title: '首场魁地奇找球手首秀与隐形衣圣诞夜',
    requiredPoints: 30,
    dateAndPlace: '1991年12月25日 · 厄里斯魔镜废弃教室',
  },
  {
    step: 6,
    year: 1,
    yearTitle: '一年级 · 魔法石',
    title: '禁林夜巡独角兽与尼可·勒梅的秘密',
    requiredPoints: 42,
    dateAndPlace: '1992年春 · 禁林深处',
  },
  {
    step: 7,
    year: 1,
    yearTitle: '一年级 · 魔法石',
    title: '三头犬路威、巫师棋阵与镜前守护魔法石',
    requiredPoints: 55,
    dateAndPlace: '1992年6月 · 四楼禁区地下关卡',
  },

  // ==================== 二年级：密室（7 幕） ====================
  {
    step: 8,
    year: 2,
    yearTitle: '二年级 · 密室',
    title: '家养小精灵多比的警告与飞天福特汽车',
    requiredPoints: 70,
    dateAndPlace: '1992年8月 · 陋居与国王十字站外',
  },
  {
    step: 9,
    year: 2,
    yearTitle: '二年级 · 密室',
    title: '丽痕书店风波与撞上校园打人柳',
    requiredPoints: 88,
    dateAndPlace: '1992年9月1日 · 霍格沃茨城堡外墙',
  },
  {
    step: 10,
    year: 2,
    yearTitle: '二年级 · 密室',
    title: '草药课曼德拉草与墙上的血字警告',
    requiredPoints: 108,
    dateAndPlace: '1992年10月31日 · 二楼走廊',
  },
  {
    step: 11,
    year: 2,
    yearTitle: '二年级 · 密室',
    title: '游走球失控与决斗俱乐部的蛇佬腔',
    requiredPoints: 130,
    dateAndPlace: '1992年12月 · 大礼堂决斗台',
  },
  {
    step: 12,
    year: 2,
    yearTitle: '二年级 · 密室',
    title: '熬制复方汤剂潜入斯莱特林公共休息室',
    requiredPoints: 155,
    dateAndPlace: '1992年12月25日 · 地牢石墙',
  },
  {
    step: 13,
    year: 2,
    yearTitle: '二年级 · 密室',
    title: '汤姆·里德尔的空白日记与八眼巨蛛阿拉戈克',
    requiredPoints: 182,
    dateAndPlace: '1993年春 · 哭泣的桃金娘盥洗室与禁林',
  },
  {
    step: 14,
    year: 2,
    yearTitle: '二年级 · 密室',
    title: '凤凰福克斯送来分院帽与宝剑斩蛇怪',
    requiredPoints: 210,
    dateAndPlace: '1993年5月 · 斯莱特林密室',
  },

  // ==================== 三年级：阿兹卡班的囚徒（7 幕） ====================
  {
    step: 15,
    year: 3,
    yearTitle: '三年级 · 阿兹卡班的囚徒',
    title: '吹胀玛姬姑妈与午夜三层骑士公共汽车',
    requiredPoints: 240,
    dateAndPlace: '1993年8月 · 破釜酒吧',
  },
  {
    step: 16,
    year: 3,
    yearTitle: '三年级 · 阿兹卡班的囚徒',
    title: '特快列车上的摄魂怪与卢平教授的巧克力',
    requiredPoints: 275,
    dateAndPlace: '1993年9月1日 · 霍格沃茨特快',
  },
  {
    step: 17,
    year: 3,
    yearTitle: '三年级 · 阿兹卡班的囚徒',
    title: '骑乘鹰头马身有翼兽巴克比克翱翔黑湖',
    requiredPoints: 312,
    dateAndPlace: '1993年9月 · 保护神奇动物课草地',
  },
  {
    step: 18,
    year: 3,
    yearTitle: '三年级 · 阿兹卡班的囚徒',
    title: '韦斯莱双子赠予活点地图与秘道潜入霍格莫德',
    requiredPoints: 350,
    dateAndPlace: '1993年12月 · 蜂蜜公爵与三把扫帚',
  },
  {
    step: 19,
    year: 3,
    yearTitle: '三年级 · 阿兹卡班的囚徒',
    title: '博格特衣柜特训与呼神护卫（Expecto Patronum）',
    requiredPoints: 390,
    dateAndPlace: '1994年春 · 黑魔法防御术教室',
  },
  {
    step: 20,
    year: 3,
    yearTitle: '三年级 · 阿兹卡班的囚徒',
    title: '打人柳地洞与尖叫棚屋揭开小天狼星真相',
    requiredPoints: 435,
    dateAndPlace: '1994年6月6日 · 尖叫棚屋',
  },
  {
    step: 21,
    year: 3,
    yearTitle: '三年级 · 阿兹卡班的囚徒',
    title: '转动时间转换器与黑湖畔银牡鹿守护神',
    requiredPoints: 480,
    dateAndPlace: '1994年6月6日夜 · 黑湖岸边',
  },

  // ==================== 四年级：火焰杯（7 幕） ====================
  {
    step: 22,
    year: 4,
    yearTitle: '四年级 · 火焰杯',
    title: '门钥匙前往魁地奇世界杯与黑魔标记升空',
    requiredPoints: 530,
    dateAndPlace: '1994年8月 · 营地山丘',
  },
  {
    step: 23,
    year: 4,
    yearTitle: '四年级 · 火焰杯',
    title: '布斯巴顿与德姆斯特朗入场 · 火焰杯吐出第四张纸条',
    requiredPoints: 585,
    dateAndPlace: '1994年10月31日 · 大礼堂高脚杯',
  },
  {
    step: 24,
    year: 4,
    yearTitle: '四年级 · 火焰杯',
    title: '第一个项目：火弩箭飞越匈牙利树蜂夺金蛋',
    requiredPoints: 645,
    dateAndPlace: '1994年11月24日 · 巨龙竞技场',
  },
  {
    step: 25,
    year: 4,
    yearTitle: '四年级 · 火焰杯',
    title: '级长浴室水中金蛋歌声与圣诞舞会',
    requiredPoints: 710,
    dateAndPlace: '1994年12月25日 · 霍格沃茨大礼堂',
  },
  {
    step: 26,
    year: 4,
    yearTitle: '四年级 · 火焰杯',
    title: '第二个项目：吞下鳃囊草潜入黑湖营救人质',
    requiredPoints: 780,
    dateAndPlace: '1995年2月24日 · 黑湖深处人鱼村',
  },
  {
    step: 27,
    year: 4,
    yearTitle: '四年级 · 火焰杯',
    title: '第三个项目：迷宫重重陷阱与共触三强杯门钥匙',
    requiredPoints: 855,
    dateAndPlace: '1995年6月24日 · 魁地奇迷宫中心',
  },
  {
    step: 28,
    year: 4,
    yearTitle: '四年级 · 火焰杯',
    title: '小汉格顿墓地黑魔王重生与闪回咒突围',
    requiredPoints: 935,
    dateAndPlace: '1995年6月24日夜 · 里德尔府墓地',
  },

  // ==================== 五年级：凤凰社（7 幕） ====================
  {
    step: 29,
    year: 5,
    yearTitle: '五年级 · 凤凰社',
    title: '小惠金区小巷驱散摄魂怪与威森加摩听证会',
    requiredPoints: 1020,
    dateAndPlace: '1995年8月 · 魔法部地下十层',
  },
  {
    step: 30,
    year: 5,
    yearTitle: '五年级 · 凤凰社',
    title: '格里莫广场 12 号布莱克老宅与凤凰社集结',
    requiredPoints: 1110,
    dateAndPlace: '1995年8月 · 凤凰社指挥部',
  },
  {
    step: 31,
    year: 5,
    yearTitle: '五年级 · 凤凰社',
    title: '乌姆里奇接管黑魔法防御术与教育令高墙',
    requiredPoints: 1205,
    dateAndPlace: '1995年9月 · 霍格沃茨礼堂外墙',
  },
  {
    step: 32,
    year: 5,
    yearTitle: '五年级 · 凤凰社',
    title: '猪头酒吧秘密签约与有求必应屋成立邓布利多军',
    requiredPoints: 1305,
    dateAndPlace: '1995年10月 · 霍格沃茨八楼有求必应屋',
  },
  {
    step: 33,
    year: 5,
    yearTitle: '五年级 · 凤凰社',
    title: '大脑封闭术特训与韦斯莱双子烟花大闹考场',
    requiredPoints: 1410,
    dateAndPlace: '1996年春 · 大礼堂O.W.L.s考场',
  },
  {
    step: 34,
    year: 5,
    yearTitle: '五年级 · 凤凰社',
    title: '夜骐飞往伦敦潜入魔法部神秘事务司预言厅',
    requiredPoints: 1520,
    dateAndPlace: '1996年6月 · 魔法部第九层',
  },
  {
    step: 35,
    year: 5,
    yearTitle: '五年级 · 凤凰社',
    title: '帷幔后的告别与邓布利多大战伏地魔',
    requiredPoints: 1635,
    dateAndPlace: '1996年6月夜 · 魔法部正厅',
  },

  // ==================== 六年级：混血王子（7 幕） ====================
  {
    step: 36,
    year: 6,
    yearTitle: '六年级 · 混血王子',
    title: '千禧桥坍塌与陋居夜访说服斯拉格霍恩复出',
    requiredPoints: 1755,
    dateAndPlace: '1996年7月 · 巴德利·巴伯顿村',
  },
  {
    step: 37,
    year: 6,
    yearTitle: '六年级 · 混血王子',
    title: '破旧《高级魔药制作》与“混血王子”批注显威',
    requiredPoints: 1880,
    dateAndPlace: '1996年9月 · 地下魔药课教室',
  },
  {
    step: 38,
    year: 6,
    yearTitle: '六年级 · 混血王子',
    title: '冥想盆初探冈特老宅与少年汤姆·里德尔往事',
    requiredPoints: 2010,
    dateAndPlace: '1996年秋 · 校长办公室冥想盆',
  },
  {
    step: 39,
    year: 6,
    yearTitle: '六年级 · 混血王子',
    title: '三把扫帚诅咒项链与饮下福灵剂（Felix Felicis）',
    requiredPoints: 2145,
    dateAndPlace: '1997年春 · 海格小屋旁',
  },
  {
    step: 40,
    year: 6,
    yearTitle: '六年级 · 混血王子',
    title: '取得斯拉格霍恩完整记忆：七个魂器的秘密',
    requiredPoints: 2285,
    dateAndPlace: '1997年春 · 校长办公室',
  },
  {
    step: 41,
    year: 6,
    yearTitle: '六年级 · 混血王子',
    title: '幻影显形海边悬崖岩洞与绝望药水石盆',
    requiredPoints: 2430,
    dateAndPlace: '1997年6月 · 海岸阴暗岩洞',
  },
  {
    step: 42,
    year: 6,
    yearTitle: '六年级 · 混血王子',
    title: '天文塔顶的夜晚与全校举起荧光闪烁魔杖',
    requiredPoints: 2580,
    dateAndPlace: '1997年6月夜 · 霍格沃茨天文塔',
  },

  // ==================== 七年级：死亡圣器（7 幕） ====================
  {
    step: 43,
    year: 7,
    yearTitle: '七年级 · 死亡圣器',
    title: '七个波特空中突围与比尔和芙蓉的婚礼夜袭',
    requiredPoints: 2740,
    dateAndPlace: '1997年7月-8月 · 陋居帐篷',
  },
  {
    step: 44,
    year: 7,
    yearTitle: '七年级 · 死亡圣器',
    title: '潜入魔法部夺回斯莱特林挂坠盒魂器',
    requiredPoints: 2910,
    dateAndPlace: '1997年9月 · 魔法部地下审判庭',
  },
  {
    step: 45,
    year: 7,
    yearTitle: '七年级 · 死亡圣器',
    title: '戈德里克山谷圣诞夜与银牝鹿指引冰湖拔剑',
    requiredPoints: 3090,
    dateAndPlace: '1997年12月 · 迪恩森林冰湖',
  },
  {
    step: 46,
    year: 7,
    yearTitle: '七年级 · 死亡圣器',
    title: '洛夫古德家听闻三兄弟传说与马尔福庄园脱险',
    requiredPoints: 3280,
    dateAndPlace: '1998年春 · 贝壳小屋海滩',
  },
  {
    step: 47,
    year: 7,
    yearTitle: '七年级 · 死亡圣器',
    title: '骑白龙冲破古灵阁穹顶与重返霍格沃茨',
    requiredPoints: 3480,
    dateAndPlace: '1998年5月1日 · 古灵阁与猪头酒吧密道',
  },
  {
    step: 48,
    year: 7,
    yearTitle: '七年级 · 死亡圣器',
    title: '有求必应屋厉火与冥想盆读懂斯内普的记忆',
    requiredPoints: 3690,
    dateAndPlace: '1998年5月2日凌晨 · 校长室与禁林',
  },
  {
    step: 49,
    year: 7,
    yearTitle: '七年级 · 死亡圣器',
    title: '纳威斩蛇与霍格沃茨大礼堂终极决战（大结局）',
    requiredPoints: 3900,
    dateAndPlace: '1998年5月2日黎明 · 霍格沃茨城堡废墟',
  },
];

function generateId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatClock(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function App() {
  const [bottomTab, setBottomTab] = useState<BottomTab>('today');
  const [guideSubTab, setGuideSubTab] = useState<GuideSubTab>('projects');
  const [castleSubTab, setCastleSubTab] = useState<CastleSubTab>('story');
  const [selectedStoryYear, setSelectedStoryYear] = useState<number>(0);
  const [isReady, setIsReady] = useState(false);

  // Dexie 本地数据库数据
  const [tasks, setTasks] = useState<TaskDefinition[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [transactions, setTransactions] = useState<GalleonTransaction[]>([]);
  const [wishes, setWishes] = useState<HogsmeadeWish[]>([]);
  const [activeSession, setActiveSession] = useState<ActiveTimerSession | null>(null);

  // 扩展 RPG 状态（v6：1m简单=1XP 基准 + 西西弗斯0.1XP + 七年49幕）
  const [projects, setProjects] = useState<MainProject[]>(() => {
    try {
      const saved = localStorage.getItem('revelio_projects_v6');
      return saved ? JSON.parse(saved) : INITIAL_PROJECTS;
    } catch {
      return INITIAL_PROJECTS;
    }
  });
  const [sisyphusItems, setSisyphusItems] = useState<SisyphusCounterItem[]>(() => {
    try {
      const saved = localStorage.getItem('revelio_sisyphus_v6');
      return saved ? JSON.parse(saved) : INITIAL_SISYPHUS_ITEMS;
    } catch {
      return INITIAL_SISYPHUS_ITEMS;
    }
  });
  const [sisyphusFilterPillar, setSisyphusFilterPillar] = useState<'all' | LifePillar>('all');
  const [sisyphusCustomInputs, setSisyphusCustomInputs] = useState<Record<string, string>>(
    {}
  );

  const [languageSteles, setLanguageSteles] = useState<LanguageStele[]>(() => {
    try {
      const saved = localStorage.getItem('revelio_langs_v6');
      return saved ? JSON.parse(saved) : INITIAL_LANGUAGES;
    } catch {
      return INITIAL_LANGUAGES;
    }
  });
  const [sixSteles, setSixSteles] = useState<SixStageStele[]>(() => {
    try {
      const saved = localStorage.getItem('revelio_steles_v6');
      if (!saved) return INITIAL_STELES;
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed)
        ? parsed.map((item) => ({
            ...item,
            stageGoals:
              Array.isArray(item.stageGoals) && item.stageGoals.length === 6
                ? item.stageGoals
                : [
                    item.nextGoal || '青铜阶目标',
                    '白银阶进阶目标',
                    '黄金阶核心目标',
                    '秘银阶突破目标',
                    '贤者阶大师目标',
                    '传奇阶终极目标',
                  ],
          }))
        : INITIAL_STELES;
    } catch {
      return INITIAL_STELES;
    }
  });
  const [newSliceInputByProject, setNewSliceInputByProject] = useState<Record<string, string>>(
    {}
  );
  const [selectedOwlMail, setSelectedOwlMail] = useState<boolean>(false);

  // 折叠面板控制
  const [collapseMainSlices, setCollapseMainSlices] = useState(false);
  const [collapseHomework, setCollapseHomework] = useState(false);
  const [collapseSideQuests, setCollapseSideQuests] = useState(false);

  // 计时器与反馈弹窗状态
  const [nowTs, setNowTs] = useState<number>(() => Date.now());
  const [activeSliceOverlay, setActiveSliceOverlay] = useState<{
    title: string;
    pillar: LifePillar;
    reward: number;
    durationMinutes: number;
    projectId?: string;
    sliceId?: string;
    remainingSec: number;
    paused: boolean;
  } | null>(null);

  const [waxSealFeedback, setWaxSealFeedback] = useState<{
    title: string;
    galleons: number;
    xp: number;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // 中央「魔杖轻点 · 新建」大弹窗状态
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createTab, setCreateTab] = useState<CreateModalTab>('task');
  const [formActionTitle, setFormActionTitle] = useState('');
  const [formSectionGroup, setFormSectionGroup] =
    useState<TaskSectionGroup>('daily_homework');
  const [formPillar, setFormPillar] = useState<LifePillar>('wellness');
  const [formDifficulty, setFormDifficulty] = useState<5 | 15 | 30>(5);
  const [formMinutes, setFormMinutes] = useState<number>(1);
  const [formNote, setFormNote] = useState('');
  const [formProjectTitle, setFormProjectTitle] = useState('');
  const [formProjectDesc, setFormProjectDesc] = useState('');
  const [formWishTitle, setFormWishTitle] = useState('');
  const [formWishCost, setFormWishCost] = useState(50);

  // 统一编辑任务/切片弹窗状态
  const [editingTarget, setEditingTarget] = useState<EditingTarget | null>(null);

  // 霍格莫德商店商品编辑弹窗状态
  const [editingWish, setEditingWish] = useState<{
    id: string;
    title: string;
    costGalleons: number;
  } | null>(null);

  // 成就碑林新建/编辑弹窗状态
  const [steleModal, setSteleModal] = useState<{
    mode: 'create' | 'edit';
    id?: string;
    title: string;
    subtitle: string;
    pillar: LifePillar;
    stageGoals: [string, string, string, string, string, string];
  } | null>(null);

  // 西西弗斯新建/编辑弹窗状态
  const [sisyphusModal, setSisyphusModal] = useState<{
    mode: 'create' | 'edit';
    id?: string;
    title: string;
    unit: string;
    pillar: LifePillar;
    tierTitles: [string, string, string, string, string, string];
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoFinishingRef = useRef(false);

  useEffect(() => {
    localStorage.setItem('revelio_projects_v6', JSON.stringify(projects));
  }, [projects]);

  useEffect(() => {
    localStorage.setItem('revelio_sisyphus_v6', JSON.stringify(sisyphusItems));
  }, [sisyphusItems]);

  useEffect(() => {
    localStorage.setItem('revelio_langs_v6', JSON.stringify(languageSteles));
  }, [languageSteles]);

  useEffect(() => {
    localStorage.setItem('revelio_steles_v6', JSON.stringify(sixSteles));
  }, [sixSteles]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const triggerWaxSeal = useCallback((title: string, galleons: number, xp: number) => {
    setWaxSealFeedback({
      title,
      galleons: round1(galleons),
      xp: round1(xp),
    });
    setTimeout(() => {
      setWaxSealFeedback(null);
    }, 1200);
  }, []);

  const reloadAllData = useCallback(async () => {
    const [allTasks, allLogs, allTxs, allWishes, session] = await Promise.all([
      db.tasks.toArray(),
      db.logs.toArray(),
      db.transactions.toArray(),
      db.wishes.toArray(),
      db.timerSession.get('current'),
    ]);
    setTasks(allTasks);
    setLogs(allLogs);
    setTransactions(allTxs);
    setWishes(allWishes);
    setActiveSession(session ?? null);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      await initializeSeedDataIfNeeded();
      if (!mounted) return;
      await reloadAllData();
      if (mounted) setIsReady(true);
    })();
    return () => {
      mounted = false;
    };
  }, [reloadAllData]);

  // 计时器每秒刷新
  useEffect(() => {
    const timer = setInterval(() => {
      setNowTs(Date.now());
      setActiveSliceOverlay((prev) => {
        if (!prev || prev.paused) return prev;
        if (prev.remainingSec <= 1) return null;
        return { ...prev, remainingSec: prev.remainingSec - 1 };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  /** 完成任务写入 IndexedDB（1分钟简单=1XP；简单*1，中等*1.5，高难度*2） */
  const completeTaskAndReward = useCallback(
    async (
      task: TaskDefinition,
      options?: {
        startedAt?: number;
        actualDurationSec?: number;
        overrideReward?: number;
      }
    ) => {
      const completedAt = Date.now();
      const startedAt = options?.startedAt ?? completedAt;
      const defaultSec =
        task.defaultDurationSec && task.defaultDurationSec !== 900
          ? task.defaultDurationSec
          : 60;
      const actualDurationSec = options?.actualDurationSec ?? defaultSec;
      const minutes = Math.max(1, Math.round(actualDurationSec / 60));
      // 兼容旧 seed 默认值（以前 seed 默认是 10/15/20，映射到简单 5）
      const inferredDiff: 5 | 15 | 30 =
        task.galleonReward === 30
          ? 30
          : task.galleonReward === 15 && task.defaultDurationSec !== 900
          ? 15
          : 5;
      const earnedReward =
        options?.overrideReward ?? calculateTaskReward(inferredDiff, minutes);

      const logId = generateId('log');
      const newLog: ActivityLog = {
        id: logId,
        taskId: task.id,
        pillar: task.pillar,
        dateKey: toLocalDateKey(completedAt),
        startedAt,
        completedAt,
        actualDurationSec,
        galleonsEarned: earnedReward,
        sealTriggered: true,
      };

      const tx: GalleonTransaction = {
        id: generateId('tx'),
        type: 'earn_task',
        amount: earnedReward,
        referenceId: logId,
        description: `完成：${task.title}`,
        timestamp: completedAt,
      };

      await db.transaction(
        'rw',
        [db.logs, db.transactions, db.timerSession],
        async () => {
          await db.logs.add(newLog);
          await db.transactions.add(tx);
          await db.timerSession.delete('current');
        }
      );

      await reloadAllData();
      triggerWaxSeal(task.title, earnedReward, earnedReward);
    },
    [reloadAllData, triggerWaxSeal]
  );

  /** 撤销今日任务完成状态 */
  const revertTaskTodayCompletion = useCallback(
    async (taskId: string, todayDateStr: string) => {
      const matchingLogs = await db.logs
        .where('taskId')
        .equals(taskId)
        .filter((l) => l.dateKey === todayDateStr)
        .toArray();

      if (matchingLogs.length === 0) return;

      const latestLog = matchingLogs.sort((a, b) => b.completedAt - a.completedAt)[0];

      await db.transaction('rw', [db.logs, db.transactions], async () => {
        await db.logs.delete(latestLog.id);
        const relatedTxs = await db.transactions
          .filter((tx) => tx.referenceId === latestLog.id)
          .toArray();
        for (const tx of relatedTxs) {
          await db.transactions.delete(tx.id);
        }
      });
    },
    []
  );

  // 监听 Dexie 倒计时归零
  useEffect(() => {
    if (!activeSession || activeSession.pausedAt || autoFinishingRef.current) return;
    const { isFinished } = getRemainingSeconds(activeSession, nowTs);
    if (isFinished) {
      const targetTask = tasks.find((t) => t.id === activeSession.taskId);
      if (targetTask) {
        autoFinishingRef.current = true;
        completeTaskAndReward(targetTask, {
          startedAt: activeSession.startedAt,
          actualDurationSec: activeSession.targetDurationSec,
        }).finally(() => {
          autoFinishingRef.current = false;
        });
      }
    }
  }, [activeSession, nowTs, tasks, completeTaskAndReward]);

  const handleStartTaskFocus = async (task: TaskDefinition, focusMinutes: number) => {
    if (activeSession) {
      showToast('已有正在进行的专注切片');
      return;
    }
    const now = Date.now();
    await db.timerSession.put({
      id: 'current',
      taskId: task.id,
      startedAt: now,
      targetDurationSec: focusMinutes * 60,
      pausedAccumulatedMs: 0,
    });
    setNowTs(now);
    await reloadAllData();
  };

  /** 完成主线项目中的切片 */
  const handleCompleteProjectSlice = async (projectId: string, sliceId: string) => {
    const targetProj = projects.find((p) => p.id === projectId);
    const targetSlice = targetProj?.slices.find((s) => s.id === sliceId);
    if (!targetProj || !targetSlice || targetSlice.completed) return;

    const reward = calculateTaskReward(targetSlice.difficulty, targetSlice.minutes);
    const now = Date.now();
    const logId = generateId('log');

    const syntheticLog: ActivityLog = {
      id: logId,
      taskId: `proj-slice-${sliceId}`,
      pillar: targetProj.pillar,
      dateKey: toLocalDateKey(now),
      startedAt: now - targetSlice.minutes * 60 * 1000,
      completedAt: now,
      actualDurationSec: targetSlice.minutes * 60,
      galleonsEarned: reward,
      sealTriggered: true,
    };

    const tx: GalleonTransaction = {
      id: generateId('tx'),
      type: 'earn_task',
      amount: reward,
      referenceId: logId,
      description: `主线切片：${targetSlice.title}`,
      timestamp: now,
    };

    await db.transaction('rw', [db.logs, db.transactions], async () => {
      await db.logs.add(syntheticLog);
      await db.transactions.add(tx);
    });

    setProjects((prev) =>
      prev.map((p) =>
        p.id === projectId
          ? {
              ...p,
              slices: p.slices.map((s) =>
                s.id === sliceId ? { ...s, completed: true } : s
              ),
            }
          : p
      )
    );

    setActiveSliceOverlay(null);
    await reloadAllData();
    triggerWaxSeal(targetSlice.title, reward, reward);
  };

  /** 西西弗斯累计计数（每 1 个增加 +0.1 XP，不增加加隆） */
  const handleAddSisyphusCount = async (itemId: string, delta: number) => {
    const amount = Math.floor(Number(delta));
    if (!amount || amount <= 0) {
      showToast('请输入大于 0 的整数');
      return;
    }
    const target = sisyphusItems.find((i) => i.id === itemId);
    if (!target) return;

    const prevTier = calculateSisyphusTier(target.totalCount).tierIndex;
    const nextTotal = target.totalCount + amount;
    const nextTierInfo = calculateSisyphusTier(nextTotal);
    const earnedXp = round1(amount * 0.1);

    setSisyphusItems((prev) =>
      prev.map((i) => (i.id === itemId ? { ...i, totalCount: nextTotal } : i))
    );

    // 写入 logs 仅用于增加 XP（每 1 个 = 0.1 XP），不写入加隆交易
    const now = Date.now();
    await db.logs.add({
      id: generateId('log-sis'),
      taskId: `sisyphus-${itemId}`,
      pillar: target.pillar,
      dateKey: toLocalDateKey(now),
      startedAt: now,
      completedAt: now,
      actualDurationSec: amount * 2,
      galleonsEarned: earnedXp,
      sealTriggered: nextTierInfo.tierIndex > prevTier,
    });

    await reloadAllData();

    if (nextTierInfo.tierIndex > prevTier) {
      const unlockedTitle =
        target.tierTitles[nextTierInfo.tierIndex - 1] || nextTierInfo.tierName;
      showToast(
        `🎉 突破 ${nextTierInfo.tierIndex * 100} ${target.unit}！解锁「${nextTierInfo.tierName} · ${unlockedTitle}」(+${formatNum(earnedXp)} XP)`
      );
    } else {
      showToast(
        `${target.title} +${amount} ${target.unit}（+${formatNum(earnedXp)} XP · 不计加隆）`
      );
    }
  };

  /** 保存西西弗斯新建/编辑弹窗 */
  const handleSaveSisyphusModal = (e: FormEvent) => {
    e.preventDefault();
    if (!sisyphusModal || !sisyphusModal.title.trim()) return;

    const cleanedTitles: [string, string, string, string, string, string] = [
      sisyphusModal.tierTitles[0].trim() || '青铜初行者',
      sisyphusModal.tierTitles[1].trim() || '白银坚持者',
      sisyphusModal.tierTitles[2].trim() || '黄金精进者',
      sisyphusModal.tierTitles[3].trim() || '秘银苦行者',
      sisyphusModal.tierTitles[4].trim() || '贤者掌控者',
      sisyphusModal.tierTitles[5].trim() || '传奇不朽者',
    ];

    if (sisyphusModal.mode === 'create') {
      const created: SisyphusCounterItem = {
        id: generateId('sis'),
        title: sisyphusModal.title.trim(),
        unit: sisyphusModal.unit.trim() || '个',
        pillar: sisyphusModal.pillar,
        totalCount: 0,
        tierTitles: cleanedTitles,
      };
      setSisyphusItems((prev) => [...prev, created]);
      setSisyphusModal(null);
      showToast(`已添加西西弗斯累计项「${created.title}」`);
    } else if (sisyphusModal.mode === 'edit' && sisyphusModal.id) {
      setSisyphusItems((prev) =>
        prev.map((item) =>
          item.id === sisyphusModal.id
            ? {
                ...item,
                title: sisyphusModal.title.trim(),
                unit: sisyphusModal.unit.trim() || item.unit,
                pillar: sisyphusModal.pillar,
                tierTitles: cleanedTitles,
              }
            : item
        )
      );
      setSisyphusModal(null);
      showToast('西西弗斯项目已更新');
    }
  };

  /** 手动上下移动“教授的每日作业”顺序 */
  const handleMoveHomeworkOrder = async (taskId: string, direction: 'up' | 'down') => {
    const sorted = [...dailyHomeworkTasks].sort(
      (a, b) => (a.scrollOrder ?? 0) - (b.scrollOrder ?? 0)
    );
    const idx = sorted.findIndex((t) => t.id === taskId);
    if (idx === -1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= sorted.length) return;

    const temp = sorted[idx];
    sorted[idx] = sorted[swapIdx];
    sorted[swapIdx] = temp;

    await db.transaction('rw', db.tasks, async () => {
      for (let i = 0; i < sorted.length; i++) {
        await db.tasks.update(sorted[i].id, { scrollOrder: i + 1 });
      }
    });
    await reloadAllData();
  };

  /** 保存统一编辑弹窗的所有改动 */
  const handleSaveEditedTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingTarget || !editingTarget.title.trim()) return;

    const todayStr = toLocalDateKey(Date.now());
    const newMinutes = Math.max(1, editingTarget.minutes);
    const newReward = calculateTaskReward(editingTarget.difficulty, newMinutes);

    if (editingTarget.kind === 'db_task') {
      const existingTask = tasks.find((t) => t.id === editingTarget.id);
      if (!existingTask) return;

      const wasCompletedToday = logs.some(
        (l) => l.taskId === existingTask.id && l.dateKey === todayStr
      );

      if (editingTarget.sectionGroup === 'main_slice') {
        if (wasCompletedToday) {
          await revertTaskTodayCompletion(existingTask.id, todayStr);
        }
        await db.tasks.delete(existingTask.id);

        const targetProj =
          projects.find((p) => p.pillar === editingTarget.pillar) ?? projects[0];
        if (targetProj) {
          setProjects((prev) =>
            prev.map((p) =>
              p.id === targetProj.id
                ? {
                    ...p,
                    slices: [
                      ...p.slices,
                      {
                        id: generateId('sl'),
                        title: editingTarget.title.trim(),
                        difficulty: editingTarget.difficulty,
                        minutes: newMinutes,
                        completed: editingTarget.isCompleted,
                      },
                    ],
                  }
                : p
            )
          );
        }
        await reloadAllData();
        setEditingTarget(null);
        showToast('已更新并移入主线迷雾切片');
        return;
      }

      // 存储 difficulty 标记（5 / 15 / 30）供后续精确计算
      await db.tasks.update(existingTask.id, {
        title: editingTarget.title.trim(),
        pillar: editingTarget.pillar,
        subCategory: editingTarget.sectionGroup,
        defaultDurationSec: newMinutes * 60,
        galleonReward: editingTarget.difficulty,
        unlockAfterTaskId: editingTarget.unlockAfterTaskId || undefined,
        isNonResetMilestone: editingTarget.sectionGroup === 'daily_homework',
        archived: false,
      });

      if (wasCompletedToday && !editingTarget.isCompleted) {
        await revertTaskTodayCompletion(existingTask.id, todayStr);
        await reloadAllData();
        setEditingTarget(null);
        showToast('已改回「未完成」状态，对应加隆与 XP 已扣回');
        return;
      }

      if (!wasCompletedToday && editingTarget.isCompleted) {
        const updatedTask = await db.tasks.get(existingTask.id);
        if (updatedTask) {
          await completeTaskAndReward(updatedTask, {
            actualDurationSec: newMinutes * 60,
            overrideReward: newReward,
          });
        }
        setEditingTarget(null);
        return;
      }

      await reloadAllData();
      setEditingTarget(null);
      showToast('任务属性已更新');
      return;
    }

    if (editingTarget.kind === 'project_slice' && editingTarget.projectId) {
      const targetProj = projects.find((p) => p.id === editingTarget.projectId);
      const targetSlice = targetProj?.slices.find((s) => s.id === editingTarget.id);
      if (!targetProj || !targetSlice) return;

      const wasCompleted = targetSlice.completed;

      if (editingTarget.sectionGroup !== 'main_slice') {
        if (wasCompleted) {
          await revertTaskTodayCompletion(`proj-slice-${editingTarget.id}`, todayStr);
        }
        setProjects((prev) =>
          prev.map((p) =>
            p.id === editingTarget.projectId
              ? {
                  ...p,
                  slices: p.slices.filter((s) => s.id !== editingTarget.id),
                }
              : p
          )
        );
        const createdTask: TaskDefinition = {
          id: generateId('task'),
          title: editingTarget.title.trim(),
          pillar: editingTarget.pillar,
          subCategory: editingTarget.sectionGroup,
          mode: 'micro_timer',
          defaultDurationSec: newMinutes * 60,
          galleonReward: editingTarget.difficulty,
          isMainScrollSlice: true,
          scrollOrder: tasks.length + 1,
          unlockAfterTaskId: editingTarget.unlockAfterTaskId || undefined,
          isNonResetMilestone: editingTarget.sectionGroup === 'daily_homework',
          milestoneStep: 7,
          archived: false,
          createdAt: Date.now(),
        };
        await db.tasks.add(createdTask);
        if (editingTarget.isCompleted) {
          await completeTaskAndReward(createdTask, {
            actualDurationSec: newMinutes * 60,
            overrideReward: newReward,
          });
        } else {
          await reloadAllData();
        }
        setEditingTarget(null);
        showToast('已更新任务属性与所属分类');
        return;
      }

      setProjects((prev) =>
        prev.map((p) =>
          p.id === editingTarget.projectId
            ? {
                ...p,
                pillar: editingTarget.pillar,
                slices: p.slices.map((s) =>
                  s.id === editingTarget.id
                    ? {
                        ...s,
                        title: editingTarget.title.trim(),
                        difficulty: editingTarget.difficulty,
                        minutes: newMinutes,
                        completed: editingTarget.isCompleted,
                      }
                    : s
                ),
              }
            : p
        )
      );

      if (wasCompleted && !editingTarget.isCompleted) {
        const syntheticId = `proj-slice-${editingTarget.id}`;
        const matchingLogs = await db.logs
          .where('taskId')
          .equals(syntheticId)
          .toArray();
        if (matchingLogs.length > 0) {
          const latest = matchingLogs[matchingLogs.length - 1];
          await db.transaction('rw', [db.logs, db.transactions], async () => {
            await db.logs.delete(latest.id);
            const txs = await db.transactions
              .filter((tx) => tx.referenceId === latest.id)
              .toArray();
            for (const tx of txs) {
              await db.transactions.delete(tx.id);
            }
          });
          await reloadAllData();
        }
        setEditingTarget(null);
        showToast('主线切片已改回「未完成」，后续切片已重新锁定');
        return;
      }

      if (!wasCompleted && editingTarget.isCompleted) {
        await handleCompleteProjectSlice(editingTarget.projectId, editingTarget.id);
        setEditingTarget(null);
        return;
      }

      setEditingTarget(null);
      showToast('主线切片属性已更新');
    }
  };

  /** 在编辑弹窗中删除该任务 */
  const handleDeleteEditingTarget = async () => {
    if (!editingTarget) return;
    if (editingTarget.kind === 'db_task') {
      await db.tasks.delete(editingTarget.id);
      await reloadAllData();
    } else if (editingTarget.kind === 'project_slice' && editingTarget.projectId) {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === editingTarget.projectId
            ? {
                ...p,
                slices: p.slices.filter((s) => s.id !== editingTarget.id),
              }
            : p
        )
      );
    }
    setEditingTarget(null);
    showToast('已删除该切片');
  };

  /** 保存编辑后的霍格莫德商品 */
  const handleSaveEditedWish = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingWish || !editingWish.title.trim()) return;
    await db.wishes.update(editingWish.id, {
      title: editingWish.title.trim(),
      costGalleons: Math.max(1, Number(editingWish.costGalleons) || 10),
    });
    await reloadAllData();
    setEditingWish(null);
    showToast('霍格莫德心愿已更新');
  };

  /** 删除/下架霍格莫德商品 */
  const handleDeleteWish = async (wishId: string) => {
    await db.wishes.delete(wishId);
    await reloadAllData();
    setEditingWish(null);
    showToast('已下架并删除该心愿');
  };

  /** 保存新建或编辑的自定义 6 阶成就石碑 */
  const handleSaveSteleModal = (e: FormEvent) => {
    e.preventDefault();
    if (!steleModal || !steleModal.title.trim()) return;

    const cleanedGoals: [string, string, string, string, string, string] = [
      steleModal.stageGoals[0].trim() || '青铜阶目标',
      steleModal.stageGoals[1].trim() || '白银阶目标',
      steleModal.stageGoals[2].trim() || '黄金阶目标',
      steleModal.stageGoals[3].trim() || '秘银阶目标',
      steleModal.stageGoals[4].trim() || '贤者阶目标',
      steleModal.stageGoals[5].trim() || '传奇阶目标',
    ];

    if (steleModal.mode === 'create') {
      const created: SixStageStele = {
        id: generateId('stele'),
        pillar: steleModal.pillar,
        title: steleModal.title.trim(),
        subtitle: steleModal.subtitle.trim() || '自定义六阶成就碑',
        stage: 0,
        stageGoals: cleanedGoals,
      };
      setSixSteles((prev) => [...prev, created]);
      setSteleModal(null);
      showToast(`已创建自定义成就碑「${created.title}」`);
    } else if (steleModal.mode === 'edit' && steleModal.id) {
      setSixSteles((prev) =>
        prev.map((s) =>
          s.id === steleModal.id
            ? {
                ...s,
                title: steleModal.title.trim(),
                subtitle: steleModal.subtitle.trim() || s.subtitle,
                pillar: steleModal.pillar,
                stageGoals: cleanedGoals,
              }
            : s
        )
      );
      setSteleModal(null);
      showToast('成就石碑各阶段目标已更新');
    }
  };

  /** 一键重置为全新一周目（所有经验、加隆、印章、记录全清零） */
  const handleResetAllProgressToZero = async () => {
    await db.transaction(
      'rw',
      [db.logs, db.transactions, db.timerSession],
      async () => {
        await db.logs.clear();
        await db.transactions.clear();
        await db.timerSession.clear();
      }
    );
    setProjects(INITIAL_PROJECTS);
    setSisyphusItems(INITIAL_SISYPHUS_ITEMS);
    setLanguageSteles(INITIAL_LANGUAGES);
    setSixSteles(INITIAL_STELES);
    await reloadAllData();
    showToast('已重置为御幸 遥 · 一周目初始状态（全部归零）');
  };

  /** 「四分五裂」魔法拆解 */
  const handleDiffindoSplit = (projectId: string) => {
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const nextIdx = p.slices.length + 1;
        const added: MainProjectSlice[] = [
          {
            id: generateId('sl'),
            title: `${p.title} · 微启动第 ${nextIdx} 步（只做最基础准备）`,
            difficulty: 5,
            minutes: 5,
            completed: false,
          },
          {
            id: generateId('sl'),
            title: `${p.title} · 核心推进第 ${nextIdx + 1} 步（专注 5 分钟）`,
            difficulty: 15,
            minutes: 5,
            completed: false,
          },
        ];
        return { ...p, slices: [...p.slices, ...added] };
      })
    );
    showToast('四分五裂！已将大目标切分为新的 5 分钟微启动切片');
  };

  /** 手动往主线项目添加切片 */
  const handleManualAddSlice = (projectId: string) => {
    const text = (newSliceInputByProject[projectId] || '').trim();
    if (!text) {
      showToast('请先在左侧输入框填写切片动作名称');
      return;
    }
    setProjects((prev) =>
      prev.map((p) =>
        p.id === projectId
          ? {
              ...p,
              slices: [
                ...p.slices,
                {
                  id: generateId('sl'),
                  title: text,
                  difficulty: 15,
                  minutes: 5,
                  completed: false,
                },
              ],
            }
          : p
      )
    );
    setNewSliceInputByProject((prev) => ({ ...prev, [projectId]: '' }));
    showToast('新 5 分钟切片已加入迷雾队列');
  };

  /** 推进六阶成就碑林 */
  const handleAdvanceStele = async (steleId: string) => {
    const target = sixSteles.find((s) => s.id === steleId);
    if (!target || target.stage >= 6) return;
    const nextStage = Math.min(6, target.stage + 1);
    setSixSteles((prev) =>
      prev.map((s) => (s.id === steleId ? { ...s, stage: nextStage } : s))
    );

    const tx: GalleonTransaction = {
      id: generateId('tx'),
      type: 'earn_all_rounder_seal',
      amount: 15,
      referenceId: steleId,
      description: `点亮成就碑「${target.title}」· ${STAGE_NAMES[nextStage]}阶`,
      timestamp: Date.now(),
    };
    await db.transactions.add(tx);
    await reloadAllData();
    triggerWaxSeal(`${target.title} · ${STAGE_NAMES[nextStage]}阶`, 15, 15);
  };

  /** 兑换霍格莫德愿望 */
  const handleRedeemWish = async (wish: HogsmeadeWish) => {
    if (galleonBalance < wish.costGalleons) {
      showToast(
        `加隆不足（还差 ${formatNum(wish.costGalleons - galleonBalance)} 加隆）`
      );
      return;
    }
    const tx: GalleonTransaction = {
      id: generateId('tx'),
      type: 'spend_wish',
      amount: -wish.costGalleons,
      referenceId: wish.id,
      description: `兑换心愿：${wish.title}`,
      timestamp: Date.now(),
    };
    await db.transaction('rw', [db.transactions, db.wishes], async () => {
      await db.transactions.add(tx);
      await db.wishes.update(wish.id, {
        redeemedCount: wish.redeemedCount + 1,
      });
    });
    await reloadAllData();
    showToast(`已兑换「${wish.title}」`);
  };

  /** 提交底部中央「魔杖轻点 · 新建」表单 */
  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (createTab === 'task') {
      if (!formActionTitle.trim()) return;
      const minutes = Math.max(1, formMinutes);
      const reward = calculateTaskReward(formDifficulty, minutes);

      if (formSectionGroup === 'main_slice') {
        const targetProj =
          projects.find((p) => p.pillar === formPillar) ?? projects[0];
        if (targetProj) {
          setProjects((prev) =>
            prev.map((p) =>
              p.id === targetProj.id
                ? {
                    ...p,
                    slices: [
                      ...p.slices,
                      {
                        id: generateId('sl'),
                        title: formActionTitle.trim(),
                        difficulty: formDifficulty,
                        minutes,
                        completed: false,
                      },
                    ],
                  }
                : p
            )
          );
        }
      } else {
        const maxOrder = tasks.reduce(
          (max, t) => Math.max(max, t.scrollOrder ?? 0),
          0
        );
        const newTask: TaskDefinition = {
          id: generateId('task'),
          title: formActionTitle.trim(),
          pillar: formPillar,
          subCategory: formSectionGroup,
          mode: 'micro_timer',
          defaultDurationSec: minutes * 60,
          galleonReward: formDifficulty, // 存储难度标记（5/15/30）
          isMainScrollSlice: true,
          scrollOrder: maxOrder + 1,
          isNonResetMilestone: formSectionGroup === 'daily_homework',
          milestoneStep: 7,
          archived: false,
          createdAt: Date.now(),
        };
        await db.tasks.add(newTask);
        await reloadAllData();
      }

      setFormActionTitle('');
      setFormNote('');
      setShowCreateModal(false);
      showToast(`已写入羊皮纸卷轴（预计奖励 +${formatNum(reward)} XP）`);
      return;
    }

    if (createTab === 'project') {
      if (!formProjectTitle.trim()) return;
      const createdProj: MainProject = {
        id: generateId('proj'),
        title: formProjectTitle.trim(),
        pillar: formPillar,
        subtitle:
          formProjectDesc.trim() || '把大目标切成 5 分钟的物理启动动作，一次只显形一片。',
        slices: [
          {
            id: generateId('sl'),
            title: `${formProjectTitle.trim()} · 第一步微启动（5分钟）`,
            difficulty: 5,
            minutes: 5,
            completed: false,
          },
        ],
      };
      setProjects((prev) => [...prev, createdProj]);
      setFormProjectTitle('');
      setFormProjectDesc('');
      setShowCreateModal(false);
      setBottomTab('guide');
      setGuideSubTab('projects');
      showToast('新主线项目已创建');
      return;
    }

    if (createTab === 'wish') {
      if (!formWishTitle.trim()) return;
      await db.wishes.add({
        id: generateId('wish'),
        title: formWishTitle.trim(),
        costGalleons: Math.max(1, Number(formWishCost) || 50),
        iconName: 'Sparkles',
        redeemedCount: 0,
        isAvailable: true,
        createdAt: Date.now(),
      });
      setFormWishTitle('');
      setShowCreateModal(false);
      setBottomTab('castle');
      setCastleSubTab('hogsmeade');
      await reloadAllData();
      showToast('新心愿已上架霍格莫德');
    }
  };

  /** 导入 JSON 备份 */
  const handleFileImport = async (e: { target: HTMLInputElement }) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importBackupFromJsonText(text);
      await reloadAllData();
      showToast(`已恢复 ${res.importedTasks} 个任务与 ${res.importedLogs} 条记录`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败');
    } finally {
      e.target.value = '';
    }
  };

  // ================= 核心派生计算 =================
  const todayKey = toLocalDateKey(nowTs);
  const rolling7Stats = useMemo(
    () => calculateRolling7DayWindow(logs, nowTs),
    [logs, nowTs]
  );
  const galleonBalance = useMemo(
    () => round1(calculateGalleonBalance(transactions)),
    [transactions]
  );

  // 总 XP（含小数精度修正，每 100 XP 升 1 级）
  const totalXp = useMemo(
    () => round1(logs.reduce((acc, l) => acc + (l.galleonsEarned || 0), 0)),
    [logs]
  );
  const wizardLevel = Math.floor(totalXp / 100) + 1;
  const xpInCurrentLevel = round1(totalXp % 100);

  const todayLogs = useMemo(
    () => logs.filter((l) => l.dateKey === todayKey),
    [logs, todayKey]
  );
  const todayMana = useMemo(
    () => round1(todayLogs.reduce((acc, l) => acc + (l.galleonsEarned || 0), 0)),
    [todayLogs]
  );
  // 每获得 1 XP 同步增加 1 学院杯积分（与 49 幕剧情里程碑 0~3900 分匹配）
  const houseCupPoints = useMemo(() => Math.floor(totalXp), [totalXp]);

  const waxSealCount = useMemo(() => {
    const steleSeals = sixSteles.reduce((sum, s) => sum + s.stage, 0);
    const weeklySeals = transactions.filter(
      (t) => t.type === 'earn_all_rounder_seal'
    ).length;
    return steleSeals + weeklySeals;
  }, [sixSteles, transactions]);

  const visibleMainSlices = useMemo(() => {
    const list: {
      project: MainProject;
      slice: MainProjectSlice;
      hiddenFogCount: number;
    }[] = [];
    for (const proj of projects) {
      const uncompleted = proj.slices.filter((s) => !s.completed);
      if (uncompleted.length > 0) {
        list.push({
          project: proj,
          slice: uncompleted[0],
          hiddenFogCount: uncompleted.length - 1,
        });
      }
    }
    return list;
  }, [projects]);

  const dailyHomeworkTasks = useMemo(
    () =>
      tasks
        .filter((t) => !t.archived && t.subCategory !== 'side_quest')
        .sort((a, b) => (a.scrollOrder ?? 0) - (b.scrollOrder ?? 0)),
    [tasks]
  );
  const sideQuestTasks = useMemo(
    () =>
      tasks
        .filter((t) => !t.archived && t.subCategory === 'side_quest')
        .sort((a, b) => (a.scrollOrder ?? 0) - (b.scrollOrder ?? 0)),
    [tasks]
  );

  const filteredSisyphusItems = useMemo(
    () =>
      sisyphusFilterPillar === 'all'
        ? sisyphusItems
        : sisyphusItems.filter((item) => item.pillar === sisyphusFilterPillar),
    [sisyphusItems, sisyphusFilterPillar]
  );

  const filteredStoryMilestones = useMemo(
    () =>
      selectedStoryYear === 0
        ? FULL_SEVEN_YEARS_STORY
        : FULL_SEVEN_YEARS_STORY.filter((m) => m.year === selectedStoryYear),
    [selectedStoryYear]
  );

  const nextLockedStory = useMemo(
    () => FULL_SEVEN_YEARS_STORY.find((m) => houseCupPoints < m.requiredPoints) ?? null,
    [houseCupPoints]
  );

  const pillarStats = useMemo(() => {
    const result: Record<LifePillar, { xp: number; level: number; ratio: number }> = {
      athletics: { xp: 0, level: 1, ratio: 0.12 },
      languages: { xp: 0, level: 1, ratio: 0.12 },
      finance: { xp: 0, level: 1, ratio: 0.12 },
      wellness: { xp: 0, level: 1, ratio: 0.12 },
      arts_crafts: { xp: 0, level: 1, ratio: 0.12 },
    };
    for (const l of logs) {
      result[l.pillar].xp = round1(result[l.pillar].xp + (l.galleonsEarned || 0));
    }
    (Object.keys(result) as LifePillar[]).forEach((p) => {
      const xp = result[p].xp;
      result[p].level = Math.floor(xp / 100) + 1;
      result[p].ratio = Math.min(1, Math.max(0.12, (xp % 100) / 100));
    });
    return result;
  }, [logs]);

  const activeTimerTask = useMemo(
    () => (activeSession ? tasks.find((t) => t.id === activeSession.taskId) ?? null : null),
    [activeSession, tasks]
  );
  const timerDisplay = useMemo(
    () => (activeSession ? getRemainingSeconds(activeSession, nowTs) : null),
    [activeSession, nowTs]
  );

  if (!isReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0c0f16] text-amber-200/80">
        <Sparkles className="mr-2 h-5 w-5 animate-spin text-amber-400" />
        <span className="text-sm tracking-widest">REVELIO 1991 · 正在展开羊皮纸...</span>
      </div>
    );
  }

  const radarOrder: LifePillar[] = [
    'athletics',
    'languages',
    'finance',
    'wellness',
    'arts_crafts',
  ];
  const radarPoints = radarOrder
    .map((pillar, idx) => {
      const angle = (-90 + idx * 72) * (Math.PI / 180);
      const r = 78 * pillarStats[pillar].ratio;
      const x = 110 + r * Math.cos(angle);
      const y = 110 + r * Math.sin(angle);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="min-h-screen bg-[#0c0f16] text-[#e8e3d9] selection:bg-amber-500/30">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(217,175,92,0.06),_transparent_55%)]" />

      <main className="relative mx-auto max-w-2xl px-4 pt-5 pb-32">
        {/* =====================================================================
            板块 1：今日（Today）
           ===================================================================== */}
        {bottomTab === 'today' && (
          <div className="space-y-4">
            {/* 顶部新生名片：御幸 遥 · 赫奇帕奇 */}
            <section className="rounded-2xl border border-slate-800/90 bg-[#131722]/95 p-4 shadow-xl">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-full border border-yellow-500/40 bg-yellow-950/30 font-serif text-base font-bold text-yellow-300">
                    赫
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h1 className="font-serif text-lg font-bold tracking-wide text-stone-100">
                        御幸 遥
                      </h1>
                      <span className="text-xs font-medium text-yellow-400/95">赫奇帕奇</span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-400">
                      初入羊皮纸者 · 第 {wizardLevel} 级巫师
                    </p>
                  </div>
                </div>

                {/* 右上角加隆 & 火漆印章计数 */}
                <div className="flex items-center gap-4 text-right">
                  <div>
                    <div className="flex items-center justify-end gap-1 text-sm font-bold text-amber-300">
                      <Coins className="h-3.5 w-3.5 text-amber-400" />
                      <span>{formatNum(galleonBalance)}</span>
                    </div>
                    <span className="text-[10px] text-slate-400">加隆</span>
                  </div>
                  <div>
                    <div className="flex items-center justify-end gap-1 text-sm font-bold text-stone-200">
                      <Award className="h-3.5 w-3.5 text-sky-400" />
                      <span>{waxSealCount}</span>
                    </div>
                    <span className="text-[10px] text-slate-400">火漆印章</span>
                  </div>
                </div>
              </div>

              {/* 等级经验进度条 */}
              <div className="mt-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">等级 {wizardLevel}</span>
                  <span className="font-mono text-slate-400">
                    {formatNum(xpInCurrentLevel)} / 100 XP
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-600 via-amber-400 to-yellow-200 transition-all duration-500"
                    style={{ width: `${xpInCurrentLevel}%` }}
                  />
                </div>
              </div>

              {/* 今日魔力池 & 滚动 7 日圆点 */}
              <div className="mt-3.5 flex items-center justify-between border-t border-slate-800/80 pt-3 text-xs">
                <div className="flex items-center gap-1.5 text-sky-300/90">
                  <Flame className="h-3.5 w-3.5 text-sky-400" />
                  <span>今日魔力池 {formatNum(todayMana)}/250</span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1">
                    {rolling7Stats.windowDates.map((d) => {
                      const active = (rolling7Stats.dailyActivityMap[d] ?? 0) > 0;
                      return (
                        <span
                          key={d}
                          className={`h-1.5 w-1.5 rounded-full ${
                            active ? 'bg-amber-400' : 'bg-slate-700'
                          }`}
                        />
                      );
                    })}
                  </div>
                  <span className="text-[11px] text-slate-400">
                    近7日 {rolling7Stats.activeDaysCount}/7 天
                  </span>
                </div>
              </div>

              <div className="mt-2 flex items-center justify-between text-[11px] text-amber-300/80">
                <span>✦ 学院杯积分 {houseCupPoints}</span>
                <div className="flex items-center gap-2 text-slate-400">
                  <button
                    onClick={() => exportBackupToJsonFile()}
                    className="hover:text-amber-300"
                    title="导出 JSON 备份"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="hover:text-amber-300"
                    title="导入 JSON 恢复"
                  >
                    <Upload className="h-3.5 w-3.5" />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileImport}
                    className="hidden"
                  />
                </div>
              </div>
            </section>

            {/* 区块 A：主线迷雾切片 */}
            <section className="rounded-2xl border border-slate-800/90 bg-[#131722]/90 p-4">
              <div
                onClick={() => setCollapseMainSlices(!collapseMainSlices)}
                className="flex cursor-pointer items-center justify-between"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border border-amber-500/40 bg-amber-950/40 text-xs text-amber-300">
                    ◎
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-stone-100">主线迷雾切片</h2>
                    <p className="text-[11px] text-slate-400">
                      简单×1 · 中等×1.5 · 高难度×2（1m 简单基准 = 1 XP）
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>{visibleMainSlices.length}</span>
                  {collapseMainSlices ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronUp className="h-4 w-4" />
                  )}
                </div>
              </div>

              {!collapseMainSlices && (
                <div className="mt-3.5 space-y-2.5">
                  {visibleMainSlices.map(({ project, slice, hiddenFogCount }) => {
                    const pCfg = PILLAR_CONFIG[project.pillar];
                    const reward = calculateTaskReward(slice.difficulty, slice.minutes);

                    const openSliceEditor = () =>
                      setEditingTarget({
                        kind: 'project_slice',
                        id: slice.id,
                        projectId: project.id,
                        title: slice.title,
                        sectionGroup: 'main_slice',
                        pillar: project.pillar,
                        difficulty: slice.difficulty,
                        minutes: slice.minutes,
                        unlockAfterTaskId: '',
                        isCompleted: slice.completed,
                      });

                    return (
                      <div key={slice.id} className="space-y-2">
                        <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#181d2b] px-3.5 py-3">
                          <div className="flex flex-1 items-center gap-3 pr-2">
                            <button
                              onClick={() =>
                                handleCompleteProjectSlice(project.id, slice.id)
                              }
                              title="直接完成并盖章"
                              className="h-5 w-5 shrink-0 rounded-full border border-slate-600 transition hover:border-amber-400 hover:bg-amber-400/20"
                            />
                            <div
                              onClick={openSliceEditor}
                              className="flex-1 cursor-pointer"
                            >
                              <p className="text-sm font-medium text-stone-100">
                                {slice.title}
                              </p>
                              <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
                                <span
                                  className={`rounded border px-1.5 py-0.2 text-[10px] ${pCfg.tagStyle}`}
                                >
                                  {pCfg.shortName}
                                </span>
                                <span>
                                  {slice.difficulty === 30
                                    ? '高难度 ×2'
                                    : slice.difficulty === 15
                                    ? '中等 ×1.5'
                                    : '简单 ×1'}
                                </span>
                                <span>◎ {slice.minutes}m</span>
                                <span className="text-amber-300/90">
                                  +{formatNum(reward)}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              onClick={() =>
                                setActiveSliceOverlay({
                                  title: slice.title,
                                  pillar: project.pillar,
                                  reward,
                                  durationMinutes: slice.minutes,
                                  projectId: project.id,
                                  sliceId: slice.id,
                                  remainingSec: slice.minutes * 60,
                                  paused: false,
                                })
                              }
                              className="rounded-full border border-sky-500/40 bg-sky-950/50 px-3 py-1 text-xs font-medium text-sky-300 transition hover:bg-sky-900/70"
                            >
                              专注 {slice.minutes}m
                            </button>
                            <button
                              onClick={openSliceEditor}
                              title="编辑切片属性或更改状态"
                              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {hiddenFogCount > 0 && (
                          <div className="rounded-xl border border-dashed border-slate-800/90 bg-[#10141e] px-3.5 py-2.5 text-center text-[11px] text-slate-400">
                            {project.title} 还有 {hiddenFogCount} 片切片在迷雾中 —— 完成上一片才会显形
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 区块 B：教授的每日作业 */}
            <section className="rounded-2xl border border-slate-800/90 bg-[#131722]/90 p-4">
              <div
                onClick={() => setCollapseHomework(!collapseHomework)}
                className="flex cursor-pointer items-center justify-between"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border border-sky-500/40 bg-sky-950/40 text-xs text-sky-300">
                    ✦
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-stone-100">教授的每日作业</h2>
                    <p className="text-[11px] text-slate-400">
                      1 分钟简单任务 = +1 XP · 可上下调整顺序
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>{dailyHomeworkTasks.length}</span>
                  {collapseHomework ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronUp className="h-4 w-4" />
                  )}
                </div>
              </div>

              {!collapseHomework && (
                <div className="mt-3.5 space-y-2.5">
                  {dailyHomeworkTasks.map((task, idx) => {
                    const pCfg = PILLAR_CONFIG[task.pillar];
                    const doneToday = todayLogs.some((l) => l.taskId === task.id);
                    const nonResetStat = calculateNonResetStats(task, logs);
                    const isFogLocked = Boolean(
                      task.unlockAfterTaskId &&
                        !todayLogs.some((l) => l.taskId === task.unlockAfterTaskId)
                    );
                    const prereqTask = task.unlockAfterTaskId
                      ? tasks.find((t) => t.id === task.unlockAfterTaskId)
                      : null;

                    // 兼容旧 seed 初始值（900s 视为默认 1 分钟简单任务）
                    const inferredDiff: 5 | 15 | 30 =
                      task.galleonReward === 30
                        ? 30
                        : task.galleonReward === 15 && task.defaultDurationSec !== 900
                        ? 15
                        : 5;
                    const displayMinutes =
                      task.defaultDurationSec && task.defaultDurationSec !== 900
                        ? Math.max(1, Math.round(task.defaultDurationSec / 60))
                        : 1;
                    const dynamicReward = calculateTaskReward(inferredDiff, displayMinutes);

                    const openTaskEditor = () =>
                      setEditingTarget({
                        kind: 'db_task',
                        id: task.id,
                        title: task.title,
                        sectionGroup:
                          (task.subCategory as TaskSectionGroup) || 'daily_homework',
                        pillar: task.pillar,
                        difficulty: inferredDiff,
                        minutes: displayMinutes,
                        unlockAfterTaskId: task.unlockAfterTaskId || '',
                        isCompleted: doneToday,
                      });

                    return (
                      <div
                        key={task.id}
                        className="relative overflow-hidden rounded-xl border border-slate-800 bg-[#181d2b] px-3.5 py-3"
                      >
                        {isFogLocked && (
                          <div className="absolute inset-0 z-10 flex items-center justify-between bg-[#10131c]/85 px-3.5 backdrop-blur-[2px]">
                            <div className="flex items-center gap-2 text-xs text-slate-300">
                              <Lock className="h-3.5 w-3.5 text-amber-400" />
                              <span>
                                迷雾锁定：完成「{prereqTask?.title ?? '前置任务'}」后显形
                              </span>
                            </div>
                            <button
                              onClick={openTaskEditor}
                              className="rounded border border-slate-700 bg-slate-800/90 px-2 py-0.5 text-[11px] text-slate-300 hover:text-amber-300"
                            >
                              编辑
                            </button>
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-1 items-center gap-2.5 pr-1">
                            <div className="flex flex-col gap-0.5 text-slate-500">
                              <button
                                onClick={() => handleMoveHomeworkOrder(task.id, 'up')}
                                disabled={idx === 0}
                                title="上移"
                                className="rounded p-0.5 hover:bg-slate-800 hover:text-amber-300 disabled:opacity-25"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => handleMoveHomeworkOrder(task.id, 'down')}
                                disabled={idx === dailyHomeworkTasks.length - 1}
                                title="下移"
                                className="rounded p-0.5 hover:bg-slate-800 hover:text-amber-300 disabled:opacity-25"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                            </div>

                            <button
                              onClick={() => {
                                if (doneToday) {
                                  openTaskEditor();
                                } else {
                                  completeTaskAndReward(task, {
                                    actualDurationSec: displayMinutes * 60,
                                    overrideReward: dynamicReward,
                                  });
                                }
                              }}
                              title={
                                doneToday
                                  ? '已完成 · 点击可改回未完成或编辑属性'
                                  : '点击完成并盖章'
                              }
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                                doneToday
                                  ? 'border-amber-400 bg-amber-400 text-slate-950'
                                  : 'border-slate-600 hover:border-amber-400'
                              }`}
                            >
                              {doneToday && <Check className="h-3 w-3 stroke-[3]" />}
                            </button>

                            <div
                              onClick={openTaskEditor}
                              className="flex-1 cursor-pointer"
                            >
                              <p
                                className={`text-sm font-medium ${
                                  doneToday
                                    ? 'text-slate-400 line-through'
                                    : 'text-stone-100'
                                }`}
                              >
                                {task.title}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                                <span
                                  className={`rounded border px-1.5 py-0.2 text-[10px] ${pCfg.tagStyle}`}
                                >
                                  {pCfg.shortName}
                                </span>
                                <span>
                                  {inferredDiff === 30
                                    ? '高难度 ×2'
                                    : inferredDiff === 15
                                    ? '中等 ×1.5'
                                    : '简单 ×1'}
                                </span>
                                <span>◎ {displayMinutes}m</span>
                                <span className="text-amber-300/90">
                                  +{formatNum(dynamicReward)}
                                </span>
                                {nonResetStat.totalCompletions > 0 && (
                                  <span className="text-emerald-400/80">
                                    · 累计 {nonResetStat.totalCompletions} 次
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              onClick={() =>
                                handleStartTaskFocus(task, displayMinutes)
                              }
                              className="rounded-full border border-sky-500/40 bg-sky-950/50 px-2.5 py-1 text-xs font-medium text-sky-300 transition hover:bg-sky-900/70"
                            >
                              专注 {displayMinutes}m
                            </button>
                            <button
                              onClick={openTaskEditor}
                              title="编辑任务属性或改回未完成"
                              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 区块 C：城堡奇遇支线 */}
            <section className="rounded-2xl border border-slate-800/90 bg-[#131722]/90 p-4">
              <div
                onClick={() => setCollapseSideQuests(!collapseSideQuests)}
                className="flex cursor-pointer items-center justify-between"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border border-amber-500/40 bg-amber-950/40 text-xs text-amber-300">
                    ▲
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-stone-100">城堡奇遇支线</h2>
                    <p className="text-[11px] text-slate-400">一次性琐事，顺手就清</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>{sideQuestTasks.length}</span>
                  {collapseSideQuests ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronUp className="h-4 w-4" />
                  )}
                </div>
              </div>

              {!collapseSideQuests && (
                <div className="mt-3.5 space-y-2.5">
                  {sideQuestTasks.length === 0 ? (
                    <p className="py-2 text-center text-xs text-slate-500">
                      暂无奇遇支线，点击底部中央金色魔杖「新建」即可添加
                    </p>
                  ) : (
                    sideQuestTasks.map((sq) => {
                      const pCfg = PILLAR_CONFIG[sq.pillar];
                      const doneToday = todayLogs.some((l) => l.taskId === sq.id);
                      const sqMinutes =
                        sq.defaultDurationSec && sq.defaultDurationSec !== 900
                          ? Math.max(1, Math.round(sq.defaultDurationSec / 60))
                          : 1;
                      const inferredDiff: 5 | 15 | 30 =
                        sq.galleonReward === 30
                          ? 30
                          : sq.galleonReward === 15 && sq.defaultDurationSec !== 900
                          ? 15
                          : 5;
                      const sqReward = calculateTaskReward(inferredDiff, sqMinutes);

                      const openSqEditor = () =>
                        setEditingTarget({
                          kind: 'db_task',
                          id: sq.id,
                          title: sq.title,
                          sectionGroup: 'side_quest',
                          pillar: sq.pillar,
                          difficulty: inferredDiff,
                          minutes: sqMinutes,
                          unlockAfterTaskId: sq.unlockAfterTaskId || '',
                          isCompleted: doneToday,
                        });

                      return (
                        <div
                          key={sq.id}
                          className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#181d2b] px-3.5 py-3"
                        >
                          <div className="flex flex-1 items-center gap-3 pr-2">
                            <button
                              onClick={() => {
                                if (doneToday) {
                                  openSqEditor();
                                } else {
                                  completeTaskAndReward(sq, {
                                    actualDurationSec: sqMinutes * 60,
                                    overrideReward: sqReward,
                                  });
                                }
                              }}
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                                doneToday
                                  ? 'border-amber-400 bg-amber-400 text-slate-950'
                                  : 'border-slate-600 hover:border-amber-400'
                              }`}
                            >
                              {doneToday && <Check className="h-3 w-3 stroke-[3]" />}
                            </button>
                            <div onClick={openSqEditor} className="flex-1 cursor-pointer">
                              <p
                                className={`text-sm font-medium ${
                                  doneToday
                                    ? 'text-slate-400 line-through'
                                    : 'text-stone-100'
                                }`}
                              >
                                {sq.title}
                              </p>
                              <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
                                <span
                                  className={`rounded border px-1.5 py-0.2 text-[10px] ${pCfg.tagStyle}`}
                                >
                                  {pCfg.shortName}
                                </span>
                                <span>
                                  {inferredDiff === 30
                                    ? '高难度 ×2'
                                    : inferredDiff === 15
                                    ? '中等 ×1.5'
                                    : '简单 ×1'}
                                </span>
                                <span>◎ {sqMinutes}m</span>
                                <span className="text-amber-300/90">
                                  +{formatNum(sqReward)}
                                </span>
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleStartTaskFocus(sq, sqMinutes)}
                              className="rounded-full border border-sky-500/40 bg-sky-950/50 px-3 py-1 text-xs font-medium text-sky-300"
                            >
                              专注 {sqMinutes}m
                            </button>
                            <button
                              onClick={openSqEditor}
                              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </section>
          </div>
        )}

        {/* =====================================================================
            板块 2：指南（主线拆解 · 西西弗斯 · 七语石碑）
           ===================================================================== */}
        {bottomTab === 'guide' && (
          <div className="space-y-5">
            <div>
              <p className="text-xs tracking-wider text-amber-400/80">实战指南书</p>
              <h1 className="mt-1 font-serif text-2xl font-bold text-stone-100">
                主线拆解 · 西西弗斯 · 七语
              </h1>
              <p className="mt-1 text-xs text-slate-400">
                切分大目标、推石累计微动作、倍增晋级七门语言石碑。
              </p>
            </div>

            <div className="grid grid-cols-3 rounded-full border border-slate-800 bg-[#131722] p-1">
              <button
                onClick={() => setGuideSubTab('projects')}
                className={`rounded-full py-2 text-xs font-semibold transition ${
                  guideSubTab === 'projects'
                    ? 'bg-gradient-to-r from-[#f3d078] to-[#b88930] text-slate-950 shadow'
                    : 'text-slate-400 hover:text-stone-200'
                }`}
              >
                主线拆解
              </button>
              <button
                onClick={() => setGuideSubTab('sisyphus')}
                className={`rounded-full py-2 text-xs font-semibold transition ${
                  guideSubTab === 'sisyphus'
                    ? 'bg-gradient-to-r from-[#f3d078] to-[#b88930] text-slate-950 shadow'
                    : 'text-slate-400 hover:text-stone-200'
                }`}
              >
                西西弗斯
              </button>
              <button
                onClick={() => setGuideSubTab('languages')}
                className={`rounded-full py-2 text-xs font-semibold transition ${
                  guideSubTab === 'languages'
                    ? 'bg-gradient-to-r from-[#f3d078] to-[#b88930] text-slate-950 shadow'
                    : 'text-slate-400 hover:text-stone-200'
                }`}
              >
                七语石碑
              </button>
            </div>

            {/* 子标签 1：主线拆解 */}
            {guideSubTab === 'projects' && (
              <div className="space-y-4">
                <button
                  onClick={() => {
                    setCreateTab('project');
                    setShowCreateModal(true);
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-amber-500/40 bg-[#131722]/70 py-3.5 text-xs font-medium text-amber-300 transition hover:border-amber-400 hover:bg-amber-950/20"
                >
                  <Plus className="h-4 w-4" />
                  <span>新建主线项目</span>
                </button>

                {projects.map((proj) => {
                  const pCfg = PILLAR_CONFIG[proj.pillar];
                  const doneCount = proj.slices.filter((s) => s.completed).length;
                  const firstUncompletedIdx = proj.slices.findIndex((s) => !s.completed);

                  return (
                    <div
                      key={proj.id}
                      className="rounded-2xl border border-slate-800/90 bg-[#131722] p-4"
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-amber-500/40 bg-amber-950/30 font-serif text-sm font-bold text-amber-300">
                            {pCfg.charBadge}
                          </div>
                          <div>
                            <h3 className="text-base font-semibold text-stone-100">
                              {proj.title}
                            </h3>
                            <p className="text-[11px] text-slate-400">
                              {pCfg.fullName} · {doneCount}/{proj.slices.length} 片已完成
                            </p>
                          </div>
                        </div>

                        <button
                          onClick={() =>
                            setProjects((prev) => prev.filter((p) => p.id !== proj.id))
                          }
                          className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-400 hover:text-rose-400"
                        >
                          删除项目
                        </button>
                      </div>

                      <p className="mt-3 text-xs text-slate-400">{proj.subtitle}</p>

                      <div className="mt-3.5 space-y-2">
                        {proj.slices.map((sl, index) => {
                          const isCurrentRevealed =
                            !sl.completed && index === firstUncompletedIdx;
                          const isFogLocked =
                            !sl.completed &&
                            firstUncompletedIdx !== -1 &&
                            index > firstUncompletedIdx;
                          const slReward = calculateTaskReward(sl.difficulty, sl.minutes);

                          const openSliceEdit = () =>
                            setEditingTarget({
                              kind: 'project_slice',
                              id: sl.id,
                              projectId: proj.id,
                              title: sl.title,
                              sectionGroup: 'main_slice',
                              pillar: proj.pillar,
                              difficulty: sl.difficulty,
                              minutes: sl.minutes,
                              unlockAfterTaskId: '',
                              isCompleted: sl.completed,
                            });

                          return (
                            <div
                              key={sl.id}
                              onClick={openSliceEdit}
                              className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800/90 bg-[#181d2b] px-3 py-2.5 transition hover:border-amber-500/40"
                            >
                              <div className="flex items-center gap-2.5">
                                <GripVertical className="h-3.5 w-3.5 text-slate-600" />
                                <span className="text-xs text-slate-500">{index + 1}</span>
                                <div>
                                  <p
                                    className={`text-xs font-medium ${
                                      sl.completed
                                        ? 'text-slate-400 line-through'
                                        : isFogLocked
                                        ? 'text-slate-400'
                                        : 'text-stone-100'
                                    }`}
                                  >
                                    {sl.title}
                                  </p>
                                  <p className="mt-0.5 text-[10px] text-slate-500">
                                    {sl.difficulty === 30
                                      ? '高难度 ×2'
                                      : sl.difficulty === 15
                                      ? '中等 ×1.5'
                                      : '简单 ×1'}{' '}
                                    · {sl.minutes}m · +{formatNum(slReward)} XP ·{' '}
                                    {sl.completed
                                      ? '已完成（点击可改回未完成）'
                                      : isCurrentRevealed
                                      ? '当前显形'
                                      : '迷雾锁定'}
                                  </p>
                                </div>
                              </div>

                              <div
                                className="flex items-center gap-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {sl.completed && (
                                  <button
                                    onClick={openSliceEdit}
                                    className="rounded border border-amber-500/30 bg-amber-950/30 px-2 py-0.5 text-[11px] text-amber-300/90 hover:bg-amber-900/40"
                                  >
                                    已录 · 编辑
                                  </button>
                                )}
                                {isCurrentRevealed && (
                                  <button
                                    onClick={() =>
                                      handleCompleteProjectSlice(proj.id, sl.id)
                                    }
                                    className="rounded border border-sky-500/40 bg-sky-950/60 px-2 py-0.5 text-[10px] text-sky-300"
                                  >
                                    完成显形
                                  </button>
                                )}
                                {isFogLocked && (
                                  <Lock className="h-3.5 w-3.5 text-slate-500" />
                                )}
                                <button
                                  onClick={openSliceEdit}
                                  title="编辑切片"
                                  className="text-slate-500 hover:text-amber-300"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="mt-3.5 flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => handleDiffindoSplit(proj.id)}
                          className="flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-950/50 px-3 py-1.5 text-xs font-medium text-sky-300 transition hover:bg-sky-900/70"
                        >
                          <Scissors className="h-3.5 w-3.5" />
                          <span>四分五裂</span>
                        </button>

                        <input
                          type="text"
                          placeholder="输入下一步 5 分钟微动作..."
                          value={newSliceInputByProject[proj.id] || ''}
                          onChange={(e) =>
                            setNewSliceInputByProject((prev) => ({
                              ...prev,
                              [proj.id]: e.target.value,
                            }))
                          }
                          className="min-w-[140px] flex-1 rounded-lg border border-slate-800 bg-[#0f131c] px-2.5 py-1.5 text-xs text-stone-200 placeholder:text-slate-600 focus:border-amber-500/50 focus:outline-none"
                        />

                        <button
                          onClick={() => handleManualAddSlice(proj.id)}
                          className="flex items-center gap-1 text-xs text-slate-300 hover:text-amber-300"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>手动添加切片</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 子标签 2：西西弗斯（每 1 个 = +0.1 XP，不计加隆） */}
            {guideSubTab === 'sisyphus' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-slate-800/90 bg-[#131722] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-stone-100">
                        西西弗斯推石 · 按个数定量累积
                      </h2>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        每完成 1 个增加 +0.1 XP（不计加隆），每满 100 个解锁新等阶称号
                      </p>
                    </div>
                    <button
                      onClick={() =>
                        setSisyphusModal({
                          mode: 'create',
                          title: '',
                          unit: '个',
                          pillar: 'athletics',
                          tierTitles: [
                            '青铜初行者',
                            '白银坚持者',
                            '黄金精进者',
                            '秘银苦行者',
                            '贤者掌控者',
                            '传奇不朽者',
                          ],
                        })
                      }
                      className="rounded-full border border-amber-500/40 bg-amber-950/30 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-900/40"
                    >
                      + 新建西西弗斯项目
                    </button>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <button
                      onClick={() => setSisyphusFilterPillar('all')}
                      className={`rounded-full px-2.5 py-1 text-[11px] transition ${
                        sisyphusFilterPillar === 'all'
                          ? 'bg-amber-400 font-semibold text-slate-950'
                          : 'bg-slate-800/80 text-slate-400 hover:text-stone-200'
                      }`}
                    >
                      全部属性
                    </button>
                    {(Object.keys(PILLAR_CONFIG) as LifePillar[]).map((p) => (
                      <button
                        key={p}
                        onClick={() => setSisyphusFilterPillar(p)}
                        className={`rounded-full px-2.5 py-1 text-[11px] transition ${
                          sisyphusFilterPillar === p
                            ? 'bg-amber-400 font-semibold text-slate-950'
                            : 'bg-slate-800/80 text-slate-400 hover:text-stone-200'
                        }`}
                      >
                        {PILLAR_CONFIG[p].shortName}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  {filteredSisyphusItems.map((item) => {
                    const pCfg = PILLAR_CONFIG[item.pillar];
                    const tierInfo = calculateSisyphusTier(item.totalCount);
                    const totalSisyphusXp = round1(item.totalCount * 0.1);
                    const unlockedCustomTitle =
                      tierInfo.tierIndex > 0
                        ? item.tierTitles[tierInfo.tierIndex - 1]
                        : '尚未解锁首阶称号';
                    const nextCustomTitle =
                      tierInfo.tierIndex < 6
                        ? item.tierTitles[tierInfo.tierIndex]
                        : '已登顶传奇';

                    return (
                      <div
                        key={item.id}
                        className="rounded-2xl border border-slate-800/90 bg-[#131722] p-4"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-semibold text-stone-100">
                                {item.title}
                              </h3>
                              <span
                                className={`rounded border px-1.5 py-0.2 text-[10px] ${pCfg.tagStyle}`}
                              >
                                {pCfg.shortName}
                              </span>
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                                  tierInfo.tierIndex > 0
                                    ? 'bg-amber-950/70 text-amber-300'
                                    : 'bg-slate-800 text-slate-400'
                                }`}
                              >
                                {tierInfo.tierName} · {unlockedCustomTitle}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-slate-400">
                              总累计{' '}
                              <span className="font-mono font-bold text-amber-300">
                                {item.totalCount}
                              </span>{' '}
                              {item.unit}（+{formatNum(totalSisyphusXp)} XP） · 下一阶{' '}
                              {tierInfo.nextMilestone} {item.unit}解锁「{nextCustomTitle}」
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              onClick={() =>
                                setSisyphusModal({
                                  mode: 'edit',
                                  id: item.id,
                                  title: item.title,
                                  unit: item.unit,
                                  pillar: item.pillar,
                                  tierTitles: [...item.tierTitles] as [
                                    string,
                                    string,
                                    string,
                                    string,
                                    string,
                                    string,
                                  ],
                                })
                              }
                              title="编辑项目名称、属性与六阶称号"
                              className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-amber-300"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() =>
                                setSisyphusItems((prev) =>
                                  prev.filter((s) => s.id !== item.id)
                                )
                              }
                              title="删除项目"
                              className="rounded p-1 text-slate-600 hover:bg-slate-800 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="mt-3">
                          <div className="flex justify-between text-[10px] text-slate-400">
                            <span>当前百次冲刺进度</span>
                            <span className="font-mono">
                              {tierInfo.progressInHundred} / 100 {item.unit} (
                              {tierInfo.progressInHundred}%)
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all duration-300"
                              style={{ width: `${tierInfo.progressInHundred}%` }}
                            />
                          </div>
                        </div>

                        <div className="mt-3.5 flex flex-wrap items-center gap-2">
                          {[1, 5, 10].map((step) => (
                            <button
                              key={step}
                              onClick={() => handleAddSisyphusCount(item.id, step)}
                              className="rounded-full border border-sky-500/40 bg-sky-950/50 px-3 py-1 text-xs font-medium text-sky-300 transition hover:bg-sky-900/70"
                            >
                              +{step} ({formatNum(step * 0.1)} XP)
                            </button>
                          ))}

                          <div className="flex flex-1 items-center gap-1.5">
                            <input
                              type="number"
                              min={1}
                              max={9999}
                              placeholder="自定义个数"
                              value={sisyphusCustomInputs[item.id] || ''}
                              onChange={(e) =>
                                setSisyphusCustomInputs((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              className="w-24 rounded-lg border border-slate-800 bg-[#0f131c] px-2.5 py-1 text-xs text-stone-100 placeholder:text-slate-600 focus:border-amber-500/50 focus:outline-none"
                            />
                            <button
                              onClick={() => {
                                const val = Number(sisyphusCustomInputs[item.id]);
                                if (val > 0) {
                                  handleAddSisyphusCount(item.id, val);
                                  setSisyphusCustomInputs((prev) => ({
                                    ...prev,
                                    [item.id]: '',
                                  }));
                                } else {
                                  showToast('请先输入有效的正整数');
                                }
                              }}
                              className="rounded-lg border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 text-xs font-medium text-amber-300 hover:bg-amber-900/60"
                            >
                              记入
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 子标签 3：七语石碑（倍增晋级：5 -> 10 -> 20 -> 40 -> 80...，百分比进度条） */}
            {guideSubTab === 'languages' && (
              <div className="space-y-3">
                {languageSteles.map((item) => {
                  const lvlInfo = calculateLanguageSteleLevel(item.sessionsCompleted);
                  const sliceReward = calculateTaskReward(15, 5); // 5m 中等 = 7.5 XP

                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-slate-800/90 bg-[#131722] p-4"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-sky-500/40 bg-sky-950/40 font-serif text-sm font-bold text-sky-300">
                            {item.code}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="text-sm font-semibold text-stone-100">
                                {item.lang}
                              </h3>
                              <span className="rounded-full border border-amber-500/40 bg-amber-950/40 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                                Lv.{lvlInfo.level}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-400">
                              {item.levelLabel} · 历史总切片 {item.sessionsCompleted}
                            </p>
                          </div>
                        </div>

                        <button
                          onClick={async () => {
                            const nextTotal = item.sessionsCompleted + 1;
                            const nextLvl = calculateLanguageSteleLevel(nextTotal);
                            setLanguageSteles((prev) =>
                              prev.map((l) =>
                                l.id === item.id
                                  ? { ...l, sessionsCompleted: nextTotal }
                                  : l
                              )
                            );
                            const now = Date.now();
                            await db.logs.add({
                              id: generateId('log'),
                              taskId: item.id,
                              pillar: 'languages',
                              dateKey: toLocalDateKey(now),
                              startedAt: now - 300000,
                              completedAt: now,
                              actualDurationSec: 300,
                              galleonsEarned: sliceReward,
                              sealTriggered: true,
                            });
                            await db.transactions.add({
                              id: generateId('tx'),
                              type: 'earn_task',
                              amount: sliceReward,
                              referenceId: item.id,
                              description: `七语石碑 · ${item.lang}（Lv.${nextLvl.level}）`,
                              timestamp: now,
                            });
                            await reloadAllData();
                            triggerWaxSeal(
                              `${item.lang} · Lv.${nextLvl.level} (${nextLvl.currentInLevel}/${nextLvl.targetForLevel})`,
                              sliceReward,
                              sliceReward
                            );
                          }}
                          className="rounded-full border border-sky-500/40 bg-sky-950/60 px-3 py-1 text-xs text-sky-300 hover:bg-sky-900"
                        >
                          +1 切片 (+{formatNum(sliceReward)})
                        </button>
                      </div>

                      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-sky-500 to-amber-300 transition-all duration-300"
                          style={{ width: `${lvlInfo.percentage}%` }}
                        />
                      </div>
                      <div className="mt-1.5 flex justify-between text-[11px] text-slate-400">
                        <span>
                          Lv.{lvlInfo.level} 当前晋级进度：
                          <strong className="ml-1 font-mono text-amber-300">
                            {lvlInfo.currentInLevel}/{lvlInfo.targetForLevel}
                          </strong>
                        </span>
                        <span className="font-mono text-sky-300">
                          {lvlInfo.percentage}%（下一阶目标 {lvlInfo.targetForLevel * 2} 切片）
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* =====================================================================
            板块 3：城堡（完整一至七年级 · 每年 7 幕共 49 幕剧情）
           ===================================================================== */}
        {bottomTab === 'castle' && (
          <div className="space-y-5">
            <div>
              <p className="text-xs tracking-wider text-amber-400/80">
                1991 – 1998 · 完整七学年（49 幕）
              </p>
              <h1 className="mt-1 font-serif text-2xl font-bold text-stone-100">
                城堡与猫头鹰信箱
              </h1>
              <p className="mt-1 text-xs text-slate-400">
                一至七年级每学年 7 个电影剧情节点，随学院杯积分逐幕推进。
              </p>
            </div>

            <div className="grid grid-cols-3 rounded-full border border-slate-800 bg-[#131722] p-1">
              <button
                onClick={() => setCastleSubTab('story')}
                className={`rounded-full py-2 text-xs font-semibold transition ${
                  castleSubTab === 'story'
                    ? 'bg-gradient-to-r from-[#f3d078] to-[#b88930] text-slate-950 shadow'
                    : 'text-slate-400 hover:text-stone-200'
                }`}
              >
                七年剧情
              </button>
              <button
                onClick={() => setCastleSubTab('room')}
                className={`rounded-full py-2 text-xs font-semibold transition ${
                  castleSubTab === 'room'
                    ? 'bg-gradient-to-r from-[#f3d078] to-[#b88930] text-slate-950 shadow'
                    : 'text-slate-400 hover:text-stone-200'
                }`}
              >
                有求必应屋
              </button>
              <button
                onClick={() => setCastleSubTab('hogsmeade')}
                className={`rounded-full py-2 text-xs font-semibold transition ${
                  castleSubTab === 'hogsmeade'
                    ? 'bg-gradient-to-r from-[#f3d078] to-[#b88930] text-slate-950 shadow'
                    : 'text-slate-400 hover:text-stone-200'
                }`}
              >
                霍格莫德
              </button>
            </div>

            {castleSubTab === 'story' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-slate-800/90 bg-[#131722] p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-stone-200">
                      七学年总学院杯进度（已解锁{' '}
                      {
                        FULL_SEVEN_YEARS_STORY.filter(
                          (m) => houseCupPoints >= m.requiredPoints
                        ).length
                      }
                      /{FULL_SEVEN_YEARS_STORY.length} 幕）
                    </span>
                    <span className="font-semibold text-amber-300">{houseCupPoints} 分</span>
                  </div>
                  <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-amber-600 to-yellow-300"
                      style={{
                        width: `${Math.min(100, (houseCupPoints / 3900) * 100)}%`,
                      }}
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-slate-400">
                    {nextLockedStory
                      ? `距离下一幕「${nextLockedStory.title}」（${nextLockedStory.yearTitle}）还差 ${
                          nextLockedStory.requiredPoints - houseCupPoints
                        } 分`
                      : '🎉 已解锁霍格沃茨一至七年级全部 49 幕电影剧情！'}
                  </p>
                </div>

                {/* 学年切换胶囊 */}
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => setSelectedStoryYear(0)}
                    className={`rounded-full px-3 py-1 text-xs transition ${
                      selectedStoryYear === 0
                        ? 'bg-amber-400 font-semibold text-slate-950'
                        : 'bg-[#131722] text-slate-400 hover:text-stone-200'
                    }`}
                  >
                    全部七年 (49)
                  </button>
                  {[1, 2, 3, 4, 5, 6, 7].map((yr) => (
                    <button
                      key={yr}
                      onClick={() => setSelectedStoryYear(yr)}
                      className={`rounded-full px-3 py-1 text-xs transition ${
                        selectedStoryYear === yr
                          ? 'bg-amber-400 font-semibold text-slate-950'
                          : 'bg-[#131722] text-slate-400 hover:text-stone-200'
                      }`}
                    >
                      {['一', '二', '三', '四', '五', '六', '七'][yr - 1]}年级 (7)
                    </button>
                  ))}
                </div>

                <div className="space-y-2.5">
                  {filteredStoryMilestones.map((m) => {
                    const unlocked = houseCupPoints >= m.requiredPoints;
                    return (
                      <div
                        key={m.step}
                        className={`rounded-2xl border p-4 ${
                          unlocked
                            ? 'border-amber-500/40 bg-[#161a26]'
                            : 'border-slate-800/80 bg-[#121620]/80'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                              unlocked
                                ? 'border-amber-400/60 bg-amber-950/40 text-amber-300'
                                : 'border-slate-700 bg-slate-900 text-slate-500'
                            }`}
                          >
                            {unlocked ? m.step : <Lock className="h-3.5 w-3.5" />}
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-amber-300/90">
                                {m.yearTitle}
                              </span>
                              <h3
                                className={`text-sm font-semibold ${
                                  unlocked ? 'text-stone-100' : 'text-slate-400'
                                }`}
                              >
                                {m.title}
                              </h3>
                              <span className="text-[11px] text-slate-500">
                                {m.requiredPoints} 分
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-slate-500">
                              {m.dateAndPlace}
                            </p>
                            {m.note && (
                              <button
                                onClick={() => setSelectedOwlMail(!selectedOwlMail)}
                                className="mt-2 flex items-center gap-1 text-[11px] text-amber-300/90 hover:underline"
                              >
                                <Mail className="h-3 w-3" />
                                <span>{m.note}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-2">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span className="font-semibold">猫头鹰信箱</span>
                    <span className="text-slate-500">1 封</span>
                  </div>
                  <div
                    onClick={() => setSelectedOwlMail(!selectedOwlMail)}
                    className="mt-2.5 cursor-pointer rounded-2xl border border-slate-800 bg-[#131722] p-4 transition hover:border-amber-500/40"
                  >
                    <div className="flex items-start gap-3">
                      <Mail className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                      <div>
                        <h4 className="text-sm font-semibold text-stone-100">
                          霍格沃茨入学通知 · 赫奇帕奇欢迎信
                        </h4>
                        <p className="mt-1 text-xs leading-relaxed text-slate-400">
                          {selectedOwlMail
                            ? '斯普劳特院长 · 亲爱的御幸 遥：欢迎来到赫奇帕奇！从 1 分钟的微启动开始，每一个踏实落下的脚印都会累积成力量，伴你走完从一年级魔法石到七年级霍格沃茨决战的完整 49 幕征程。'
                            : '斯普劳特院长 · 亲爱的御幸 遥：欢迎来到赫奇帕奇！从 1 分钟的微启动开始...（点击展开信件）'}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {castleSubTab === 'room' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-slate-800 bg-[#131722] p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-amber-200">
                      滚动 7 日活跃罗盘
                    </h3>
                    <span className="text-xs text-slate-400">
                      已点亮 {rolling7Stats.pillarsCoveredInWindow.length}/5 大属性
                    </span>
                  </div>

                  <div className="mt-4 grid grid-cols-7 gap-2">
                    {rolling7Stats.windowDates.map((d) => {
                      const cnt = rolling7Stats.dailyActivityMap[d] ?? 0;
                      return (
                        <div
                          key={d}
                          className="flex flex-col items-center rounded-xl border border-slate-800 bg-[#181d2b] py-2.5"
                        >
                          <span className="text-[10px] text-slate-400">{d.slice(5)}</span>
                          <span
                            className={`mt-1.5 flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                              cnt > 0
                                ? 'bg-amber-400 text-slate-950'
                                : 'bg-slate-800 text-slate-500'
                            }`}
                          >
                            {cnt}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-800 bg-[#131722] p-4">
                  <h3 className="text-sm font-semibold text-amber-200">
                    节律养护 · 永不归零累计计数
                  </h3>
                  <div className="mt-3 space-y-3">
                    {dailyHomeworkTasks.map((t) => {
                      const stat = calculateNonResetStats(t, logs);
                      return (
                        <div
                          key={t.id}
                          className="rounded-xl border border-slate-800 bg-[#181d2b] p-3"
                        >
                          <div className="flex justify-between text-xs">
                            <span className="text-stone-200">{t.title}</span>
                            <span className="text-amber-300">
                              累计 {stat.totalCompletions} 次 · Lv.{stat.currentTier}
                            </span>
                          </div>
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300"
                              style={{ width: `${Math.round(stat.progressRatio * 100)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {castleSubTab === 'hogsmeade' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-2xl border border-amber-500/30 bg-[#131722] p-4">
                  <div>
                    <p className="text-xs text-slate-400">古灵阁可用加隆</p>
                    <p className="mt-0.5 text-xl font-bold text-amber-300">
                      {formatNum(galleonBalance)} 加隆
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      setCreateTab('wish');
                      setShowCreateModal(true);
                    }}
                    className="rounded-full border border-amber-500/40 bg-amber-950/40 px-3.5 py-1.5 text-xs font-medium text-amber-300"
                  >
                    + 上架心愿
                  </button>
                </div>

                <div className="space-y-2.5">
                  {wishes
                    .filter((w) => w.isAvailable)
                    .map((wish) => {
                      const canAfford = galleonBalance >= wish.costGalleons;
                      return (
                        <div
                          key={wish.id}
                          className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-[#131722] p-4"
                        >
                          <div className="min-w-0 flex-1">
                            <h4 className="truncate text-sm font-medium text-stone-100">
                              {wish.title}
                            </h4>
                            <p className="mt-1 text-xs text-amber-300/90">
                              {wish.costGalleons} 加隆 · 已兑换 {wish.redeemedCount} 次
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              onClick={() =>
                                setEditingWish({
                                  id: wish.id,
                                  title: wish.title,
                                  costGalleons: wish.costGalleons,
                                })
                              }
                              title="编辑商品名称或所需加隆"
                              className="rounded-lg border border-slate-800 bg-[#181d2b] p-2 text-slate-400 hover:border-amber-500/40 hover:text-amber-300"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => handleDeleteWish(wish.id)}
                              title="删除/下架该商品"
                              className="rounded-lg border border-slate-800 bg-[#181d2b] p-2 text-slate-400 hover:border-rose-500/40 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => handleRedeemWish(wish)}
                              disabled={!canAfford}
                              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                                canAfford
                                  ? 'bg-gradient-to-r from-[#f3d078] to-[#b88930] text-slate-950'
                                  : 'bg-slate-800 text-slate-500'
                              }`}
                            >
                              {canAfford ? '兑换' : '加隆不足'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* =====================================================================
            板块 4：档案（巫师档案：御幸 遥 · 赫奇帕奇 + 六阶成就碑林）
           ===================================================================== */}
        {bottomTab === 'profile' && (
          <div className="space-y-5">
            <div>
              <p className="text-xs tracking-wider text-amber-400/80">巫师档案</p>
              <h1 className="mt-1 font-serif text-2xl font-bold text-stone-100">
                六阶碑林
              </h1>
              <p className="mt-1 text-xs text-slate-400">
                五维平衡者会点亮全能巫师光环；每一座碑，都只记录真实发生的事。
              </p>
            </div>

            <section className="rounded-2xl border border-slate-800/90 bg-[#131722] p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full border border-yellow-500/40 bg-yellow-950/30 font-serif text-base font-bold text-yellow-300">
                    {wizardLevel}
                  </div>
                  <div>
                    <h2 className="font-serif text-lg font-bold text-stone-100">
                      御幸 遥
                    </h2>
                    <p className="text-xs text-yellow-400/90">
                      赫奇帕奇 · 初入羊皮纸者
                    </p>
                  </div>
                </div>
                <button
                  onClick={handleResetAllProgressToZero}
                  title="全部清零重置为一周目初始状态"
                  className="flex items-center gap-1 rounded-full border border-slate-700 px-2.5 py-1 text-[11px] text-slate-400 hover:border-rose-500/50 hover:text-rose-300"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>清零重开</span>
                </button>
              </div>

              <div className="mt-5 grid grid-cols-3 gap-y-4 border-t border-slate-800/80 pt-4">
                <div>
                  <p className="text-lg font-bold text-stone-100">{formatNum(totalXp)}</p>
                  <p className="text-[11px] text-slate-400">总经验</p>
                </div>
                <div>
                  <p className="text-lg font-bold text-stone-100">{wizardLevel}</p>
                  <p className="text-[11px] text-slate-400">等级</p>
                </div>
                <div>
                  <p className="text-lg font-bold text-stone-100">
                    {formatNum(galleonBalance)}
                  </p>
                  <p className="text-[11px] text-slate-400">加隆</p>
                </div>
                <div>
                  <p className="text-lg font-bold text-stone-100">{waxSealCount}</p>
                  <p className="text-[11px] text-slate-400">火漆印章</p>
                </div>
                <div>
                  <p className="text-lg font-bold text-stone-100">{houseCupPoints}</p>
                  <p className="text-[11px] text-slate-400">学院分</p>
                </div>
                <div>
                  <p className="text-lg font-bold text-stone-100">
                    {rolling7Stats.activeDaysCount}/7
                  </p>
                  <p className="text-[11px] text-slate-400">近7日活跃</p>
                </div>
              </div>
            </section>

            {/* 五维属性五边形雷达图 */}
            <section className="rounded-2xl border border-slate-800/90 bg-[#131722] p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-stone-100">五维属性</h3>
                <span className="rounded-full border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 text-[11px] text-amber-300">
                  ✦ 全能巫师光环 +15%
                </span>
              </div>

              <div className="my-3 flex justify-center">
                <svg viewBox="0 0 220 220" className="h-52 w-52">
                  {[0.25, 0.5, 0.75, 1].map((scale) => {
                    const pts = radarOrder
                      .map((_, idx) => {
                        const angle = (-90 + idx * 72) * (Math.PI / 180);
                        const x = 110 + 78 * scale * Math.cos(angle);
                        const y = 110 + 78 * scale * Math.sin(angle);
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ');
                    return (
                      <polygon
                        key={scale}
                        points={pts}
                        fill="none"
                        stroke="rgba(148,163,184,0.18)"
                        strokeWidth="1"
                      />
                    );
                  })}
                  <polygon
                    points={radarPoints}
                    fill="rgba(234,179,8,0.22)"
                    stroke="#eab308"
                    strokeWidth="1.5"
                  />
                  <text x="110" y="20" textAnchor="middle" fill="#cbd5e1" fontSize="11">
                    体魄
                  </text>
                  <text x="202" y="88" textAnchor="middle" fill="#cbd5e1" fontSize="11">
                    魔文
                  </text>
                  <text x="172" y="198" textAnchor="middle" fill="#cbd5e1" fontSize="11">
                    炼金
                  </text>
                  <text x="48" y="198" textAnchor="middle" fill="#cbd5e1" fontSize="11">
                    养护
                  </text>
                  <text x="18" y="88" textAnchor="middle" fill="#cbd5e1" fontSize="11">
                    艺术
                  </text>
                </svg>
              </div>

              <div className="space-y-2.5 text-xs">
                {radarOrder.map((p) => {
                  const cfg = PILLAR_CONFIG[p];
                  const st = pillarStats[p];
                  return (
                    <div key={p} className="flex items-center gap-3">
                      <span className="w-10 text-slate-300">{cfg.shortName}</span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r ${cfg.barColor}`}
                          style={{ width: `${Math.round(st.ratio * 100)}%` }}
                        />
                      </div>
                      <span className="w-8 text-right font-mono text-slate-400">
                        Lv.{st.level}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 成就碑林 */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-stone-100">成就碑林</h3>
                <button
                  onClick={() =>
                    setSteleModal({
                      mode: 'create',
                      title: '',
                      subtitle: '',
                      pillar: 'athletics',
                      stageGoals: ['', '', '', '', '', ''],
                    })
                  }
                  className="rounded-full border border-amber-500/40 bg-amber-950/30 px-3 py-1 text-xs text-amber-300 hover:bg-amber-900/40"
                >
                  + 新建成就
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {sixSteles.map((stele) => {
                  const isMaxed = stele.stage >= 6;
                  const nextStageIdx = Math.min(6, stele.stage + 1);
                  const currentNextGoalText = isMaxed
                    ? '已点亮全六阶传奇石碑'
                    : stele.stageGoals[stele.stage] || '等待设定目标';

                  return (
                    <div
                      key={stele.id}
                      className="rounded-2xl border border-slate-800/90 bg-[#131722] p-4"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="text-sm font-semibold text-stone-100">
                              {stele.title}
                            </h4>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] ${
                                stele.stage > 0
                                  ? 'bg-amber-950/70 text-amber-300'
                                  : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              {STAGE_NAMES[stele.stage]}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            {stele.subtitle}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() =>
                              setSteleModal({
                                mode: 'edit',
                                id: stele.id,
                                title: stele.title,
                                subtitle: stele.subtitle,
                                pillar: stele.pillar,
                                stageGoals: [...stele.stageGoals] as [
                                  string,
                                  string,
                                  string,
                                  string,
                                  string,
                                  string,
                                ],
                              })
                            }
                            title="编辑石碑各阶段名称与目标"
                            className="text-slate-500 hover:text-amber-300"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() =>
                              setSixSteles((prev) => prev.filter((s) => s.id !== stele.id))
                            }
                            title="删除石碑"
                            className="text-slate-600 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-6 gap-1">
                        {[1, 2, 3, 4, 5, 6].map((idx) => (
                          <span
                            key={idx}
                            className={`h-1 rounded-full ${
                              stele.stage >= idx ? 'bg-amber-400' : 'bg-slate-800'
                            }`}
                          />
                        ))}
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <p
                          title={currentNextGoalText}
                          className="truncate text-[11px] text-slate-400"
                        >
                          下一段：{currentNextGoalText}
                        </p>
                        <button
                          onClick={() => handleAdvanceStele(stele.id)}
                          disabled={isMaxed}
                          className="shrink-0 rounded-full border border-amber-500/50 bg-amber-950/40 px-2.5 py-1 text-[11px] font-medium text-amber-300 transition hover:bg-amber-900/60 disabled:opacity-40"
                        >
                          {isMaxed ? '已满阶' : `✓ 打卡${STAGE_NAMES[nextStageIdx]}`}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* =====================================================================
          底部悬浮导航栏
         ===================================================================== */}
      <nav className="fixed bottom-4 left-1/2 z-30 w-[94%] max-w-xl -translate-x-1/2 rounded-2xl border border-slate-800/95 bg-[#121621]/95 px-2 py-1.5 shadow-2xl backdrop-blur-md">
        <div className="grid grid-cols-5 items-center">
          <button
            onClick={() => setBottomTab('today')}
            className={`flex flex-col items-center justify-center rounded-xl py-1.5 text-[11px] transition ${
              bottomTab === 'today'
                ? 'text-amber-300'
                : 'text-slate-400 hover:text-stone-200'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span className="mt-1">今日</span>
            {bottomTab === 'today' && (
              <span className="mt-0.5 h-0.5 w-3 rounded-full bg-amber-400" />
            )}
          </button>

          <button
            onClick={() => setBottomTab('guide')}
            className={`flex flex-col items-center justify-center rounded-xl py-1.5 text-[11px] transition ${
              bottomTab === 'guide'
                ? 'text-amber-300'
                : 'text-slate-400 hover:text-stone-200'
            }`}
          >
            <Compass className="h-4 w-4" />
            <span className="mt-1">指南</span>
            {bottomTab === 'guide' && (
              <span className="mt-0.5 h-0.5 w-3 rounded-full bg-amber-400" />
            )}
          </button>

          <div className="flex flex-col items-center justify-center">
            <button
              onClick={() => {
                setCreateTab('task');
                setFormSectionGroup('daily_homework');
                setFormDifficulty(5);
                setFormMinutes(1);
                setShowCreateModal(true);
              }}
              className="-mt-7 flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-b from-[#f7dc88] to-[#b58328] text-slate-950 shadow-[0_0_25px_rgba(234,179,8,0.45)] ring-4 ring-[#0c0f16] transition hover:scale-105 active:scale-95"
            >
              <Wand2 className="h-5 w-5 stroke-[2.2]" />
            </button>
            <span className="mt-1 text-[10px] font-medium text-amber-300/90">新建</span>
          </div>

          <button
            onClick={() => setBottomTab('castle')}
            className={`flex flex-col items-center justify-center rounded-xl py-1.5 text-[11px] transition ${
              bottomTab === 'castle'
                ? 'text-amber-300'
                : 'text-slate-400 hover:text-stone-200'
            }`}
          >
            <Castle className="h-4 w-4" />
            <span className="mt-1">城堡</span>
            {bottomTab === 'castle' && (
              <span className="mt-0.5 h-0.5 w-3 rounded-full bg-amber-400" />
            )}
          </button>

          <button
            onClick={() => setBottomTab('profile')}
            className={`flex flex-col items-center justify-center rounded-xl py-1.5 text-[11px] transition ${
              bottomTab === 'profile'
                ? 'text-amber-300'
                : 'text-slate-400 hover:text-stone-200'
            }`}
          >
            <User className="h-4 w-4" />
            <span className="mt-1">档案</span>
            {bottomTab === 'profile' && (
              <span className="mt-0.5 h-0.5 w-3 rounded-full bg-amber-400" />
            )}
          </button>
        </div>
      </nav>

      {/* =====================================================================
          弹窗 1：魔杖轻点 · 新建底部抽屉（1分钟简单=1XP；简单×1，中等×1.5，高难度×2）
         ===================================================================== */}
      <AnimatePresence>
        {showCreateModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
          >
            <motion.form
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              onSubmit={handleCreateSubmit}
              className="w-full max-w-2xl rounded-t-3xl border border-slate-800 bg-[#121621] p-5 shadow-2xl sm:rounded-3xl"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-amber-300">
                  魔杖轻点 · 新建
                </span>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-700 text-slate-400 hover:text-stone-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2">
                {(
                  [
                    { key: 'task', label: '任务' },
                    { key: 'project', label: '项目' },
                    { key: 'wish', label: '心愿' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setCreateTab(t.key)}
                    className={`rounded-full border py-2 text-xs font-medium transition ${
                      createTab === t.key
                        ? 'border-amber-500/70 bg-amber-950/30 text-amber-300'
                        : 'border-slate-800 bg-[#171c29] text-slate-400'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {createTab === 'task' && (
                <div className="mt-4 space-y-3.5 text-xs">
                  <div>
                    <label className="mb-1.5 block text-slate-400">行动名称</label>
                    <input
                      type="text"
                      required
                      placeholder="例：穿上跑鞋出门 / 150分钟 Zone 2 骑跑长训"
                      value={formActionTitle}
                      onChange={(e) => setFormActionTitle(e.target.value)}
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100 placeholder:text-slate-600 focus:border-amber-500/60 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-slate-400">任务类型</label>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { key: 'main_slice', label: '主线迷雾切片' },
                          { key: 'daily_homework', label: '教授的每日作业' },
                          { key: 'side_quest', label: '城堡奇遇支线' },
                        ] as const
                      ).map((sec) => (
                        <button
                          key={sec.key}
                          type="button"
                          onClick={() => {
                            setFormSectionGroup(sec.key);
                            setFormMinutes(sec.key === 'main_slice' ? 5 : 1);
                          }}
                          className={`rounded-full border py-2 text-xs transition ${
                            formSectionGroup === sec.key
                              ? 'border-amber-500/70 bg-amber-950/30 text-amber-300'
                              : 'border-slate-800 bg-[#171c29] text-slate-400'
                          }`}
                        >
                          {sec.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-slate-400">人生属性</label>
                    <select
                      value={formPillar}
                      onChange={(e) => setFormPillar(e.target.value as LifePillar)}
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                    >
                      {(Object.keys(PILLAR_CONFIG) as LifePillar[]).map((p) => (
                        <option key={p} value={p}>
                          {PILLAR_CONFIG[p].fullName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-slate-400">
                        难度倍率（预计奖励 +
                        {formatNum(calculateTaskReward(formDifficulty, formMinutes))} XP）
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { val: 5, label: '简单 ×1' },
                            { val: 15, label: '中等 ×1.5' },
                            { val: 30, label: '高难 ×2' },
                          ] as const
                        ).map((d) => (
                          <button
                            key={d.val}
                            type="button"
                            onClick={() => setFormDifficulty(d.val)}
                            className={`rounded-full border py-2 text-[11px] transition ${
                              formDifficulty === d.val
                                ? 'border-amber-500/70 bg-amber-950/30 text-amber-300'
                                : 'border-slate-800 bg-[#171c29] text-slate-400'
                            }`}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-slate-400">
                        专注时长（支持 1m 微启动至 300m 长训）
                      </label>
                      <div className="flex items-center justify-between gap-1 rounded-xl border border-slate-800 bg-[#171c29] px-2.5 py-1.5">
                        <button
                          type="button"
                          onClick={() => setFormMinutes((m) => Math.max(1, m - 15))}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400"
                        >
                          -15
                        </button>
                        <button
                          type="button"
                          onClick={() => setFormMinutes((m) => Math.max(1, m - 1))}
                          className="h-6 w-6 rounded bg-slate-800 text-stone-300"
                        >
                          -
                        </button>
                        <span className="font-mono text-stone-100">{formMinutes}m</span>
                        <button
                          type="button"
                          onClick={() => setFormMinutes((m) => Math.min(300, m + 1))}
                          className="h-6 w-6 rounded bg-slate-800 text-stone-300"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => setFormMinutes((m) => Math.min(300, m + 30))}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-300/80"
                        >
                          +30
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-slate-400">备注（可选）</label>
                    <input
                      type="text"
                      placeholder="给自己一句提醒"
                      value={formNote}
                      onChange={(e) => setFormNote(e.target.value)}
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100 placeholder:text-slate-600"
                    />
                  </div>
                </div>
              )}

              {createTab === 'project' && (
                <div className="mt-4 space-y-3.5 text-xs">
                  <div>
                    <label className="mb-1.5 block text-slate-400">主线项目名称</label>
                    <input
                      type="text"
                      required
                      placeholder="例如：准备 Half Ironman 70.3 / 搭建量化回测框架"
                      value={formProjectTitle}
                      onChange={(e) => setFormProjectTitle(e.target.value)}
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-slate-400">所属属性</label>
                    <select
                      value={formPillar}
                      onChange={(e) => setFormPillar(e.target.value as LifePillar)}
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                    >
                      {(Object.keys(PILLAR_CONFIG) as LifePillar[]).map((p) => (
                        <option key={p} value={p}>
                          {PILLAR_CONFIG[p].fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-slate-400">一句话启动宣言</label>
                    <input
                      type="text"
                      placeholder="把大目标拆成今天就能开始的 5 分钟"
                      value={formProjectDesc}
                      onChange={(e) => setFormProjectDesc(e.target.value)}
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                    />
                  </div>
                </div>
              )}

              {createTab === 'wish' && (
                <div className="mt-4 space-y-3.5 text-xs">
                  <div>
                    <label className="mb-1.5 block text-slate-400">霍格莫德心愿名称</label>
                    <input
                      type="text"
                      required
                      placeholder="例如：周末无负罪感玩 Spiritfarer 2 小时"
                      value={formWishTitle}
                      onChange={(e) => setFormWishTitle(e.target.value)}
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-slate-400">所需加隆</label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={formWishCost}
                      onChange={(e) => setFormWishCost(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                className="mt-5 w-full rounded-xl bg-gradient-to-r from-[#b89747] to-[#8f712c] py-3 text-xs font-bold tracking-wider text-slate-950 shadow-lg transition hover:brightness-110"
              >
                写入羊皮纸
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* =====================================================================
          弹窗 2：统一「编辑任务 / 切片」弹窗
         ===================================================================== */}
      <AnimatePresence>
        {editingTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4"
          >
            <motion.form
              initial={{ y: 30, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 30, opacity: 0 }}
              onSubmit={handleSaveEditedTask}
              className="w-full max-w-2xl rounded-t-3xl border border-amber-500/40 bg-[#121621] p-5 shadow-2xl sm:rounded-3xl"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-amber-300">
                  编辑任务 / 切片 · 修改属性与状态
                </span>
                <button
                  type="button"
                  onClick={() => setEditingTarget(null)}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-700 text-slate-400 hover:text-stone-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-4 space-y-3.5 text-xs">
                <div>
                  <label className="mb-1.5 block text-slate-400">
                    当前状态（不小心点错可切回「未完成」）
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingTarget((prev) =>
                          prev ? { ...prev, isCompleted: false } : null
                        )
                      }
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 font-medium transition ${
                        !editingTarget.isCompleted
                          ? 'border-sky-400/70 bg-sky-950/50 text-sky-200'
                          : 'border-slate-800 bg-[#171c29] text-slate-400'
                      }`}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>未完成（待执行）</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingTarget((prev) =>
                          prev ? { ...prev, isCompleted: true } : null
                        )
                      }
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 font-medium transition ${
                        editingTarget.isCompleted
                          ? 'border-amber-500/70 bg-amber-950/40 text-amber-300'
                          : 'border-slate-800 bg-[#171c29] text-slate-400'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>今日已完成</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-slate-400">行动名称</label>
                  <input
                    type="text"
                    required
                    value={editingTarget.title}
                    onChange={(e) =>
                      setEditingTarget((prev) =>
                        prev ? { ...prev, title: e.target.value } : null
                      )
                    }
                    className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100 focus:border-amber-500/60 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-slate-400">任务分类</label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { key: 'main_slice', label: '主线迷雾切片' },
                        { key: 'daily_homework', label: '教授的每日作业' },
                        { key: 'side_quest', label: '城堡奇遇支线' },
                      ] as const
                    ).map((sec) => (
                      <button
                        key={sec.key}
                        type="button"
                        onClick={() =>
                          setEditingTarget((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  sectionGroup: sec.key,
                                  minutes: sec.key === 'main_slice' ? 5 : 1,
                                }
                              : null
                          )
                        }
                        className={`rounded-full border py-2 text-xs transition ${
                          editingTarget.sectionGroup === sec.key
                            ? 'border-amber-500/70 bg-amber-950/30 text-amber-300'
                            : 'border-slate-800 bg-[#171c29] text-slate-400'
                        }`}
                      >
                        {sec.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-slate-400">人生五维属性</label>
                  <select
                    value={editingTarget.pillar}
                    onChange={(e) =>
                      setEditingTarget((prev) =>
                        prev
                          ? { ...prev, pillar: e.target.value as LifePillar }
                          : null
                      )
                    }
                    className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                  >
                    {(Object.keys(PILLAR_CONFIG) as LifePillar[]).map((p) => (
                      <option key={p} value={p}>
                        {PILLAR_CONFIG[p].fullName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-slate-400">
                      难度倍率（综合奖励 +
                      {formatNum(
                        calculateTaskReward(
                          editingTarget.difficulty,
                          editingTarget.minutes
                        )
                      )}{' '}
                      XP）
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { val: 5, label: '简单 ×1' },
                          { val: 15, label: '中等 ×1.5' },
                          { val: 30, label: '高难 ×2' },
                        ] as const
                      ).map((d) => (
                        <button
                          key={d.val}
                          type="button"
                          onClick={() =>
                            setEditingTarget((prev) =>
                              prev ? { ...prev, difficulty: d.val } : null
                            )
                          }
                          className={`rounded-full border py-2 text-[11px] transition ${
                            editingTarget.difficulty === d.val
                              ? 'border-amber-500/70 bg-amber-950/30 text-amber-300'
                              : 'border-slate-800 bg-[#171c29] text-slate-400'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-slate-400">
                      专注时长（1-300 分钟 · 当前 {editingTarget.minutes}m）
                    </label>
                    <div className="flex items-center justify-between gap-1 rounded-xl border border-slate-800 bg-[#171c29] px-2.5 py-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingTarget((prev) =>
                            prev ? { ...prev, minutes: Math.max(1, prev.minutes - 15) } : null
                          )
                        }
                        className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400"
                      >
                        -15
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingTarget((prev) =>
                            prev ? { ...prev, minutes: Math.max(1, prev.minutes - 1) } : null
                          )
                        }
                        className="h-6 w-6 rounded bg-slate-800 text-stone-300"
                      >
                        -
                      </button>
                      <span className="font-mono text-stone-100">
                        {editingTarget.minutes}m
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingTarget((prev) =>
                            prev
                              ? { ...prev, minutes: Math.min(300, prev.minutes + 1) }
                              : null
                          )
                        }
                        className="h-6 w-6 rounded bg-slate-800 text-stone-300"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingTarget((prev) =>
                            prev
                              ? { ...prev, minutes: Math.min(300, prev.minutes + 30) }
                              : null
                          )
                        }
                        className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-300/80"
                      >
                        +30
                      </button>
                    </div>
                  </div>
                </div>

                {editingTarget.sectionGroup !== 'main_slice' && (
                  <div>
                    <label className="mb-1.5 block text-slate-400">
                      前置迷雾依赖（可选）
                    </label>
                    <select
                      value={editingTarget.unlockAfterTaskId}
                      onChange={(e) =>
                        setEditingTarget((prev) =>
                          prev
                            ? { ...prev, unlockAfterTaskId: e.target.value }
                            : null
                        )
                      }
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                    >
                      <option value="">无迷雾锁定（直接显形）</option>
                      {tasks
                        .filter((t) => !t.archived && t.id !== editingTarget.id)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            完成「{t.title}」后显形
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="mt-5 flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleDeleteEditingTarget}
                  className="flex items-center justify-center gap-1 rounded-xl border border-rose-900/60 bg-rose-950/30 px-4 py-3 text-xs font-medium text-rose-300 hover:bg-rose-900/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>删除</span>
                </button>
                <button
                  type="submit"
                  className="flex-1 rounded-xl bg-gradient-to-r from-[#b89747] to-[#8f712c] py-3 text-xs font-bold tracking-wider text-slate-950 shadow-lg transition hover:brightness-110"
                >
                  保存修改
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* =====================================================================
          弹窗 3：西西弗斯新建/编辑弹窗
         ===================================================================== */}
      <AnimatePresence>
        {sisyphusModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4"
          >
            <motion.form
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onSubmit={handleSaveSisyphusModal}
              className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-amber-500/40 bg-[#121621] p-5 shadow-2xl sm:rounded-3xl"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-amber-300">
                  {sisyphusModal.mode === 'create'
                    ? '新建西西弗斯累计项目'
                    : '编辑西西弗斯项目与百次称号'}
                </span>
                <button
                  type="button"
                  onClick={() => setSisyphusModal(null)}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-700 text-slate-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-slate-400">活动名称</label>
                    <input
                      type="text"
                      required
                      placeholder="例如：俯卧撑 / 悬挂举腿 / 速写线稿 / 韩语造句"
                      value={sisyphusModal.title}
                      onChange={(e) =>
                        setSisyphusModal((prev) =>
                          prev ? { ...prev, title: e.target.value } : null
                        )
                      }
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100 focus:border-amber-500/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-slate-400">计数单位</label>
                    <input
                      type="text"
                      required
                      placeholder="个 / 次 / 句 / 页"
                      value={sisyphusModal.unit}
                      onChange={(e) =>
                        setSisyphusModal((prev) =>
                          prev ? { ...prev, unit: e.target.value } : null
                        )
                      }
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-slate-400">所属人生属性</label>
                  <select
                    value={sisyphusModal.pillar}
                    onChange={(e) =>
                      setSisyphusModal((prev) =>
                        prev
                          ? { ...prev, pillar: e.target.value as LifePillar }
                          : null
                      )
                    }
                    className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                  >
                    {(Object.keys(PILLAR_CONFIG) as LifePillar[]).map((p) => (
                      <option key={p} value={p}>
                        {PILLAR_CONFIG[p].fullName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="border-t border-slate-800/80 pt-2">
                  <p className="mb-2 text-amber-300/90">
                    自定义每完成 100 单位解锁的六阶专属称号：
                  </p>
                  <div className="space-y-2">
                    {[0, 1, 2, 3, 4, 5].map((idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="w-24 shrink-0 rounded bg-slate-800/90 py-1.5 text-center text-[11px] font-medium text-amber-200">
                          {(idx + 1) * 100} · {STAGE_NAMES[idx + 1]}
                        </span>
                        <input
                          type="text"
                          required
                          placeholder={`输入累计 ${(idx + 1) * 100} 时解锁的称号...`}
                          value={sisyphusModal.tierTitles[idx]}
                          onChange={(e) => {
                            const nextTitles = [...sisyphusModal.tierTitles] as [
                              string,
                              string,
                              string,
                              string,
                              string,
                              string,
                            ];
                            nextTitles[idx] = e.target.value;
                            setSisyphusModal((prev) =>
                              prev ? { ...prev, tierTitles: nextTitles } : null
                            );
                          }}
                          className="flex-1 rounded-xl border border-slate-800 bg-[#171c29] px-3 py-2 text-stone-100 placeholder:text-slate-600 focus:border-amber-500/60 focus:outline-none"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="mt-5 w-full rounded-xl bg-gradient-to-r from-[#b89747] to-[#8f712c] py-3 text-xs font-bold tracking-wider text-slate-950 shadow-lg transition hover:brightness-110"
              >
                {sisyphusModal.mode === 'create' ? '创建西西弗斯项目' : '保存项目修改'}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* =====================================================================
          弹窗 4：霍格莫德商店商品编辑弹窗
         ===================================================================== */}
      <AnimatePresence>
        {editingWish && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4"
          >
            <motion.form
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onSubmit={handleSaveEditedWish}
              className="w-full max-w-md rounded-t-3xl border border-amber-500/40 bg-[#121621] p-5 shadow-2xl sm:rounded-3xl"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-amber-300">
                  编辑霍格莫德心愿商品
                </span>
                <button
                  type="button"
                  onClick={() => setEditingWish(null)}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-700 text-slate-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-4 space-y-3.5 text-xs">
                <div>
                  <label className="mb-1.5 block text-slate-400">心愿商品名称</label>
                  <input
                    type="text"
                    required
                    value={editingWish.title}
                    onChange={(e) =>
                      setEditingWish((prev) =>
                        prev ? { ...prev, title: e.target.value } : null
                      )
                    }
                    className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100 focus:border-amber-500/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-slate-400">所需加隆数量</label>
                  <input
                    type="number"
                    min={1}
                    max={9999}
                    required
                    value={editingWish.costGalleons}
                    onChange={(e) =>
                      setEditingWish((prev) =>
                        prev ? { ...prev, costGalleons: Number(e.target.value) } : null
                      )
                    }
                    className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100 focus:border-amber-500/60 focus:outline-none"
                  />
                </div>
              </div>

              <div className="mt-5 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleDeleteWish(editingWish.id)}
                  className="flex items-center justify-center gap-1 rounded-xl border border-rose-900/60 bg-rose-950/30 px-4 py-3 text-xs font-medium text-rose-300 hover:bg-rose-900/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>删除</span>
                </button>
                <button
                  type="submit"
                  className="flex-1 rounded-xl bg-gradient-to-r from-[#b89747] to-[#8f712c] py-3 text-xs font-bold text-slate-950"
                >
                  保存商品修改
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* =====================================================================
          弹窗 5：自定义六阶成就石碑弹窗
         ===================================================================== */}
      <AnimatePresence>
        {steleModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4"
          >
            <motion.form
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onSubmit={handleSaveSteleModal}
              className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-amber-500/40 bg-[#121621] p-5 shadow-2xl sm:rounded-3xl"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-amber-300">
                  {steleModal.mode === 'create'
                    ? '新建自定义六阶成就石碑'
                    : '编辑成就石碑与六阶目标'}
                </span>
                <button
                  type="button"
                  onClick={() => setSteleModal(null)}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-700 text-slate-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-slate-400">成就石碑名称</label>
                    <input
                      type="text"
                      required
                      placeholder="例如：自由泳破浪碑 / 量化模型大师碑"
                      value={steleModal.title}
                      onChange={(e) =>
                        setSteleModal((prev) =>
                          prev ? { ...prev, title: e.target.value } : null
                        )
                      }
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100 focus:border-amber-500/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-slate-400">所属人生属性</label>
                    <select
                      value={steleModal.pillar}
                      onChange={(e) =>
                        setSteleModal((prev) =>
                          prev
                            ? { ...prev, pillar: e.target.value as LifePillar }
                            : null
                        )
                      }
                      className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2.5 text-stone-100"
                    >
                      {(Object.keys(PILLAR_CONFIG) as LifePillar[]).map((p) => (
                        <option key={p} value={p}>
                          {PILLAR_CONFIG[p].fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-slate-400">石碑副标题（可选）</label>
                  <input
                    type="text"
                    placeholder="例如：公开水域与泳池耐力进阶碑"
                    value={steleModal.subtitle}
                    onChange={(e) =>
                      setSteleModal((prev) =>
                        prev ? { ...prev, subtitle: e.target.value } : null
                      )
                    }
                    className="w-full rounded-xl border border-slate-800 bg-[#171c29] px-3.5 py-2 text-stone-100"
                  />
                </div>

                <div className="border-t border-slate-800/80 pt-2">
                  <p className="mb-2 text-amber-300/90">
                    自定义六个阶级的挑战目标（每完成一阶自动解锁下一阶）：
                  </p>
                  <div className="space-y-2">
                    {[0, 1, 2, 3, 4, 5].map((idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="w-14 shrink-0 rounded bg-slate-800/90 py-1.5 text-center text-[11px] font-medium text-amber-200">
                          {STAGE_NAMES[idx + 1]}阶
                        </span>
                        <input
                          type="text"
                          required
                          placeholder={`输入${STAGE_NAMES[idx + 1]}阶段需要达成的具体目标...`}
                          value={steleModal.stageGoals[idx]}
                          onChange={(e) => {
                            const nextGoals = [...steleModal.stageGoals] as [
                              string,
                              string,
                              string,
                              string,
                              string,
                              string,
                            ];
                            nextGoals[idx] = e.target.value;
                            setSteleModal((prev) =>
                              prev ? { ...prev, stageGoals: nextGoals } : null
                            );
                          }}
                          className="flex-1 rounded-xl border border-slate-800 bg-[#171c29] px-3 py-2 text-stone-100 placeholder:text-slate-600 focus:border-amber-500/60 focus:outline-none"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="mt-5 w-full rounded-xl bg-gradient-to-r from-[#b89747] to-[#8f712c] py-3 text-xs font-bold tracking-wider text-slate-950 shadow-lg transition hover:brightness-110"
              >
                {steleModal.mode === 'create' ? '立下成就石碑' : '保存石碑修改'}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* =====================================================================
          弹窗 6：微启动专注结界倒计时浮层
         ===================================================================== */}
      <AnimatePresence>
        {((activeSession && activeTimerTask && timerDisplay) || activeSliceOverlay) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-md"
          >
            <div className="w-full max-w-md rounded-3xl border border-amber-500/40 bg-[#131722] p-6 text-center shadow-2xl">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-950/40 px-3 py-1 text-xs text-amber-300">
                <Timer className="h-3.5 w-3.5" />
                {activeSliceOverlay
                  ? `${activeSliceOverlay.durationMinutes} 分钟专注结界`
                  : `${Math.max(1, Math.round((activeSession?.targetDurationSec ?? 60) / 60))} 分钟极简微启动`}
              </span>

              <h3 className="mt-4 font-serif text-lg font-semibold text-stone-100">
                {activeSliceOverlay
                  ? activeSliceOverlay.title
                  : activeTimerTask?.title}
              </h3>

              <div className="my-7 font-mono text-6xl font-bold tracking-wider text-amber-300">
                {formatClock(
                  activeSliceOverlay
                    ? activeSliceOverlay.remainingSec
                    : timerDisplay?.remainingSec ?? 60
                )}
              </div>

              <div className="flex items-center justify-center gap-3">
                <button
                  onClick={async () => {
                    if (activeSliceOverlay) {
                      setActiveSliceOverlay((p) =>
                        p ? { ...p, paused: !p.paused } : null
                      );
                      return;
                    }
                    if (!activeSession) return;
                    const now = Date.now();
                    if (activeSession.pausedAt) {
                      await db.timerSession.put({
                        ...activeSession,
                        pausedAccumulatedMs:
                          activeSession.pausedAccumulatedMs + (now - activeSession.pausedAt),
                        pausedAt: undefined,
                      });
                    } else {
                      await db.timerSession.put({ ...activeSession, pausedAt: now });
                    }
                    await reloadAllData();
                  }}
                  className="flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800 px-4 py-2 text-xs text-stone-200"
                >
                  {(activeSliceOverlay?.paused || activeSession?.pausedAt) ? (
                    <>
                      <Play className="h-3.5 w-3.5 text-emerald-400" />
                      <span>继续</span>
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 text-amber-400" />
                      <span>暂停</span>
                    </>
                  )}
                </button>

                <button
                  onClick={async () => {
                    if (activeSliceOverlay) {
                      if (activeSliceOverlay.projectId && activeSliceOverlay.sliceId) {
                        await handleCompleteProjectSlice(
                          activeSliceOverlay.projectId,
                          activeSliceOverlay.sliceId
                        );
                      } else {
                        setActiveSliceOverlay(null);
                        triggerWaxSeal(
                          activeSliceOverlay.title,
                          activeSliceOverlay.reward,
                          activeSliceOverlay.reward
                        );
                      }
                      return;
                    }
                    if (activeTimerTask) {
                      await completeTaskAndReward(activeTimerTask, {
                        actualDurationSec: activeSession?.targetDurationSec ?? 60,
                      });
                    }
                  }}
                  className="flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#f3d078] to-[#b88930] px-5 py-2 text-xs font-bold text-slate-950"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>完成并盖章</span>
                </button>

                <button
                  onClick={async () => {
                    setActiveSliceOverlay(null);
                    await db.timerSession.delete('current');
                    await reloadAllData();
                  }}
                  className="rounded-full border border-slate-800 bg-slate-900 p-2 text-slate-400 hover:text-rose-400"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* =====================================================================
          弹窗 7：1.2 秒深红火漆印章盖章动效
         ===================================================================== */}
      <AnimatePresence>
        {waxSealFeedback && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ scale: 2.2, rotate: -18, opacity: 0 }}
              animate={{ scale: 1, rotate: -6, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 360, damping: 22 }}
              className="flex flex-col items-center"
            >
              <div className="flex h-32 w-32 flex-col items-center justify-center rounded-full border-4 border-red-950 bg-gradient-to-br from-red-700 via-red-800 to-red-950 shadow-[0_0_50px_rgba(185,28,28,0.8)] ring-4 ring-red-900/50">
                <span className="font-serif text-2xl font-black tracking-widest text-amber-200">
                  1991
                </span>
                <span className="mt-0.5 text-[10px] tracking-[0.2em] text-red-200">
                  SEALED
                </span>
              </div>
              <div className="mt-4 rounded-full border border-amber-500/40 bg-[#131722] px-4 py-1.5 text-center shadow-xl">
                <p className="text-xs font-semibold text-amber-300">
                  +{formatNum(waxSealFeedback.galleons)} 加隆 · +
                  {formatNum(waxSealFeedback.xp)} XP
                </p>
                <p className="text-[11px] text-slate-300">{waxSealFeedback.title}</p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 底部轻提示 */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full border border-amber-500/40 bg-[#171c29] px-4 py-2 text-xs text-amber-200 shadow-xl"
          >
            {toastMessage}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default App;