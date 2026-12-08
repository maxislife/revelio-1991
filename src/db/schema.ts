import Dexie, { type EntityTable } from 'dexie';

/** 五大生命方向 */
export type LifePillar =
  | 'athletics'   // 运动体能（铁三、5K、滑冰、引体/俯卧撑）
  | 'languages'   // 七门语言（中、英、日、韩、粤、法、西）
  | 'wellness'    // 节律养护（作息、护肤、饮食、整理 —— 非重置累计核心区）
  | 'arts_crafts' // 艺术手作（绘画、拼豆、摄影、兴趣）
  | 'finance';    // 金融与事业（财务建模、学习、工作）

/** 任务执行模式 */
export type TaskMode =
  | 'micro_timer' // 15分钟微启动计时器（防启动阻力）
  | 'quick_check'; // 直接打卡（如护肤、吃补剂、整理桌面）

/** 本地日历日字符串，严格格式：YYYY-MM-DD（基于用户本地时区） */
export type LocalDateString = string;

/** 1. 任务模板 / 今日卷轴切片定义 */
export interface TaskDefinition {
  id: string;
  title: string;
  pillar: LifePillar;
  subCategory?: string;         // 例如：'Korean' | 'Cantonese' | 'Skincare' | 'FigureSkating'
  mode: TaskMode;
  defaultDurationSec: number;   // 默认 900（15分钟），quick_check 为 0
  galleonReward: number;        // 每次完成基础奖励加隆数
  isMainScrollSlice: boolean;   // 是否属于“今日卷轴”主线切片
  scrollOrder: number;          // 今日卷轴排列顺序（1, 2, 3...）
  unlockAfterTaskId?: string;   // 迷雾锁定前置任务ID（为空表示初始可见，否则前置完成后才驱散迷雾）
  isNonResetMilestone: boolean; // 是否启用“非重置累计里程碑”（作息/护肤/饮食/整理默认 true）
  milestoneStep: number;        // 里程碑晋级阶梯（例如每累计 7 次 / 14 次 / 30 次升一阶）
  archived: boolean;
  createdAt: number;
}

/** 2. 打卡与专注日志（不可变事实表，一切统计的唯一数据源） */
export interface ActivityLog {
  id: string;
  taskId: string;
  pillar: LifePillar;
  dateKey: LocalDateString;     // 归属的本地自然日 YYYY-MM-DD
  startedAt: number;            // 毫秒时间戳（用于校准后台计时）
  completedAt: number;          // 完成时的毫秒时间戳
  actualDurationSec: number;    // 实际专注秒数
  galleonsEarned: number;       // 本次实际入账加隆
  sealTriggered: boolean;       // 是否已触发 1.2s 火漆印章动画
  note?: string;
}

/** 3. 进行中的计时器会话（持久化防刷新/防杀后台丢失） */
export interface ActiveTimerSession {
  id: 'current';                // 单例主键，同一时间只允许专注一个微切片
  taskId: string;
  startedAt: number;            // 开始时的绝对时间戳 Date.now()
  targetDurationSec: number;    // 目标秒数（如 900）
  pausedAccumulatedMs: number;  // 累计暂停毫秒数
  pausedAt?: number;            // 若当前处于暂停，记录暂停时刻时间戳
}

/** 4. 加隆账本流水（有求必应屋 & 霍格莫德愿望商店） */
export interface GalleonTransaction {
  id: string;
  type: 'earn_task' | 'earn_all_rounder_seal' | 'spend_wish';
  amount: number;               // 正数为入账，负数为消费
  referenceId: string;          // 关联的 logId、周印章日期或 wishId
  description: string;
  timestamp: number;
}

/** 5. 霍格莫德愿望商店自定义商品 */
export interface HogsmeadeWish {
  id: string;
  title: string;                // 例如：“买一盒新色号 MARD 拼豆”、“周末无负罪感游戏2小时”
  costGalleons: number;
  iconName: string;
  redeemedCount: number;
  isAvailable: boolean;
  createdAt: number;
}

/** 全量 JSON 导出备份结构 */
export interface RevelioBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  tasks: TaskDefinition[];
  logs: ActivityLog[];
  transactions: GalleonTransaction[];
  wishes: HogsmeadeWish[];
}

export class RevelioDatabase extends Dexie {
  tasks!: EntityTable<TaskDefinition, 'id'>;
  logs!: EntityTable<ActivityLog, 'id'>;
  timerSession!: EntityTable<ActiveTimerSession, 'id'>;
  transactions!: EntityTable<GalleonTransaction, 'id'>;
  wishes!: EntityTable<HogsmeadeWish, 'id'>;

  constructor() {
    super('Revelio1991DB');
    this.version(1).stores({
      tasks: 'id, pillar, isMainScrollSlice, scrollOrder, archived',
      logs: 'id, taskId, pillar, dateKey, completedAt',
      timerSession: 'id',
      transactions: 'id, type, timestamp',
      wishes: 'id, isAvailable, costGalleons',
    });
  }
}

export const db = new RevelioDatabase();