import type {
    ActivityLog,
    ActiveTimerSession,
    GalleonTransaction,
    LifePillar,
    LocalDateString,
    TaskDefinition,
  } from '../db/schema';
  
  const ALL_PILLARS: LifePillar[] = [
    'athletics',
    'languages',
    'wellness',
    'arts_crafts',
    'finance',
  ];
  
  /** 将毫秒时间戳转为本地自然日 YYYY-MM-DD（避免 UTC 偏移导致凌晨误判跨天） */
  export function toLocalDateKey(timestamp: number): LocalDateString {
    const d = new Date(timestamp);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  
  /** 生成含 referenceDate 在内的过去 N 个本地自然日集合（默认 7 天） */
  export function getRollingWindowDateKeys(
    referenceTimestamp: number,
    windowDays = 7
  ): LocalDateString[] {
    const base = new Date(referenceTimestamp);
    base.setHours(12, 0, 0, 0); // 锚定中午12点，彻底规避夏令时23/25小时跳变
  
    const keys: LocalDateString[] = [];
    for (let i = windowDays - 1; i >= 0; i--) {
      const d = new Date(base);
      d.setDate(base.getDate() - i);
      keys.push(toLocalDateKey(d.getTime()));
    }
    return keys;
  }
  
  /** 非重置累计里程碑计算结果 */
  export interface NonResetMilestoneStats {
    taskId: string;
    totalCompletions: number;     // 历史总完成次数（永不归零）
    distinctDaysCompleted: number;// 历史累计完成天数（同一天多次打卡按1天计）
    currentTier: number;          // 当前阶梯等级（0, 1, 2...）
    progressInCurrentTier: number;// 当前阶梯内已积攒次数
    nextTierTarget: number;       // 升下一阶所需步长
    progressRatio: number;        // 0 ~ 1 进度条百分比
  }
  
  /**
   * 1. 计算单个习惯的【非重置累计计数】与阶梯进度
   * 无论中间中断多少天，已累积的次数与天数永久保留，只增不减
   */
  export function calculateNonResetStats(
    task: TaskDefinition,
    allLogs: ActivityLog[]
  ): NonResetMilestoneStats {
    const taskLogs = allLogs.filter((log) => log.taskId === task.id);
    const totalCompletions = taskLogs.length;
    const distinctDaysCompleted = new Set(taskLogs.map((l) => l.dateKey)).size;
  
    const step = Math.max(1, task.milestoneStep || 7);
    const currentTier = Math.floor(totalCompletions / step);
    const progressInCurrentTier = totalCompletions % step;
  
    return {
      taskId: task.id,
      totalCompletions,
      distinctDaysCompleted,
      currentTier,
      progressInCurrentTier,
      nextTierTarget: step,
      progressRatio: progressInCurrentTier / step,
    };
  }
  
  /** 滚动 7 天窗口统计结果 */
  export interface Rolling7DayStats {
    windowDates: LocalDateString[];              // [6天前, ..., 今天]
    activeDaysCount: number;                     // 7天内至少完成1次任务的天数 (0~7)
    totalSessionsInWindow: number;               // 7天内总完成切片数
    totalMinutesInWindow: number;                // 7天内总专注分钟数
    dailyActivityMap: Record<LocalDateString, number>; // 每日完成次数（用于7日热力小圆点）
    pillarsCoveredInWindow: LifePillar[];        // 7天内点亮过的生命方向
    isAllRounderUnlocked: boolean;               // 是否集齐五大方向（可领取全能印章）
  }
  
  /**
   * 2. 计算【滚动 7 日活跃窗口】与【有求必应屋全能印章】状态
   */
  export function calculateRolling7DayWindow(
    allLogs: ActivityLog[],
    referenceTimestamp: number = Date.now()
  ): Rolling7DayStats {
    const windowDates = getRollingWindowDateKeys(referenceTimestamp, 7);
    const dateSet = new Set(windowDates);
  
    const dailyActivityMap: Record<LocalDateString, number> = {};
    for (const d of windowDates) {
      dailyActivityMap[d] = 0;
    }
  
    const windowLogs = allLogs.filter((log) => dateSet.has(log.dateKey));
    const coveredPillarSet = new Set<LifePillar>();
    let totalSec = 0;
  
    for (const log of windowLogs) {
      dailyActivityMap[log.dateKey] = (dailyActivityMap[log.dateKey] ?? 0) + 1;
      coveredPillarSet.add(log.pillar);
      totalSec += log.actualDurationSec;
    }
  
    const activeDaysCount = windowDates.filter((d) => dailyActivityMap[d] > 0).length;
    const pillarsCoveredInWindow = ALL_PILLARS.filter((p) => coveredPillarSet.has(p));
  
    return {
      windowDates,
      activeDaysCount,
      totalSessionsInWindow: windowLogs.length,
      totalMinutesInWindow: Math.round(totalSec / 60),
      dailyActivityMap,
      pillarsCoveredInWindow,
      isAllRounderUnlocked: pillarsCoveredInWindow.length === ALL_PILLARS.length,
    };
  }
  
  /** 今日卷轴切片渲染视图模型 */
  export interface ScrollSliceViewModel {
    task: TaskDefinition;
    isFogLocked: boolean;         // true = 迷雾锁定态，false = 已显形可执行
    isCompletedToday: boolean;    // 今日是否已盖章完成
    todayCompletionCount: number; // 今日完成次数
  }
  
  /**
   * 3. 计算【今日卷轴】迷雾锁定与显形状态（Revelio 核心机制）
   */
  export function evaluateTodayScrollSlices(
    tasks: TaskDefinition[],
    allLogs: ActivityLog[],
    todayKey: LocalDateString = toLocalDateKey(Date.now())
  ): ScrollSliceViewModel[] {
    const todayLogs = allLogs.filter((l) => l.dateKey === todayKey);
    const completedTodaySet = new Set(todayLogs.map((l) => l.taskId));
  
    const mainSlices = tasks
      .filter((t) => !t.archived && t.isMainScrollSlice)
      .sort((a, b) => a.scrollOrder - b.scrollOrder);
  
    return mainSlices.map((task) => {
      const todayCompletionCount = todayLogs.filter((l) => l.taskId === task.id).length;
      const isCompletedToday = todayCompletionCount > 0;
  
      // 若设置了前置依赖任务，且前置任务今天尚未完成，则当前切片处于迷雾锁定状态
      const isFogLocked = Boolean(
        task.unlockAfterTaskId && !completedTodaySet.has(task.unlockAfterTaskId)
      );
  
      return {
        task,
        isFogLocked,
        isCompletedToday,
        todayCompletionCount,
      };
    });
  }
  
  /**
   * 4. 计算当前加隆金币余额
   */
  export function calculateGalleonBalance(transactions: GalleonTransaction[]): number {
    return transactions.reduce((sum, tx) => sum + tx.amount, 0);
  }
  
  /**
   * 5. 计算 15 分钟计时器精确剩余秒数（基于时间戳差值，切后台/锁屏后恢复依然准确）
   */
  export function getRemainingSeconds(
    session: ActiveTimerSession,
    nowTimestamp: number = Date.now()
  ): { remainingSec: number; elapsedSec: number; isFinished: boolean } {
    const effectiveNow = session.pausedAt ?? nowTimestamp;
    const elapsedMs = Math.max(
      0,
      effectiveNow - session.startedAt - session.pausedAccumulatedMs
    );
    const elapsedSec = Math.floor(elapsedMs / 1000);
    const remainingSec = Math.max(0, session.targetDurationSec - elapsedSec);
  
    return {
      remainingSec,
      elapsedSec,
      isFinished: remainingSec === 0,
    };
  }