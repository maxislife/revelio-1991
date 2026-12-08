import {
    db,
    type HogsmeadeWish,
    type RevelioBackupPayload,
    type TaskDefinition,
  } from './schema';
  
  /** 预设五大生命方向微习惯与今日卷轴迷雾解锁链 */
  const DEFAULT_TASKS: TaskDefinition[] = [
    // 1. 节律养护（非重置累计里程碑核心区 - 初始直接显形，零阻力启动）
    {
      id: 'task-wellness-skincare-am',
      title: '晨间极简护肤与防晒',
      pillar: 'wellness',
      subCategory: 'Skincare',
      mode: 'quick_check',
      defaultDurationSec: 0,
      galleonReward: 10,
      isMainScrollSlice: true,
      scrollOrder: 1,
      isNonResetMilestone: true,
      milestoneStep: 7,
      archived: false,
      createdAt: 1700000001000,
    },
    {
      id: 'task-wellness-tidy-5min',
      title: '桌面与四只鹦鹉活动区随手归位',
      pillar: 'wellness',
      subCategory: 'Tidiness',
      mode: 'quick_check',
      defaultDurationSec: 0,
      galleonReward: 10,
      isMainScrollSlice: true,
      scrollOrder: 2,
      isNonResetMilestone: true,
      milestoneStep: 7,
      archived: false,
      createdAt: 1700000002000,
    },
  
    // 2. 七门语言（完成晨间护肤后驱散迷雾显形 - 15分钟微启动）
    {
      id: 'task-lang-micro-15m',
      title: '语感唤醒：粤语跟读 / 韩语延世句型 15 分钟',
      pillar: 'languages',
      subCategory: 'Cantonese & Korean',
      mode: 'micro_timer',
      defaultDurationSec: 900, // 15 分钟
      galleonReward: 25,
      isMainScrollSlice: true,
      scrollOrder: 3,
      unlockAfterTaskId: 'task-wellness-skincare-am', // 前置：完成晨间护肤后解锁
      isNonResetMilestone: false,
      milestoneStep: 10,
      archived: false,
      createdAt: 1700000003000,
    },
  
    // 3. 运动体能（完成桌面归位后驱散迷雾显形 - 15分钟微启动）
    {
      id: 'task-athletics-micro-15m',
      title: '体能启动：滑冰陆地单腿平衡 / 力量热身 15 分钟',
      pillar: 'athletics',
      subCategory: 'FigureSkating & Strength',
      mode: 'micro_timer',
      defaultDurationSec: 900,
      galleonReward: 25,
      isMainScrollSlice: true,
      scrollOrder: 4,
      unlockAfterTaskId: 'task-wellness-tidy-5min', // 前置：完成桌面归位后解锁
      isNonResetMilestone: false,
      milestoneStep: 10,
      archived: false,
      createdAt: 1700000004000,
    },
  
    // 4. 金融与事业（完成任一15分钟微启动后解锁核心专注切片）
    {
      id: 'task-finance-deep-15m',
      title: '心流切入：财务建模 / 代码与策略推演 15 分钟',
      pillar: 'finance',
      subCategory: 'Finance & Coding',
      mode: 'micro_timer',
      defaultDurationSec: 900,
      galleonReward: 30,
      isMainScrollSlice: true,
      scrollOrder: 5,
      unlockAfterTaskId: 'task-lang-micro-15m', // 前置：完成语言微启动后解锁
      isNonResetMilestone: false,
      milestoneStep: 10,
      archived: false,
      createdAt: 1700000005000,
    },
  
    // 5. 艺术手作与兴趣（自由解锁切片，随时进入心流）
    {
      id: 'task-arts-craft-15m',
      title: '灵感工坊：MARD 拼豆 / 速写 / 摄影修图 15 分钟',
      pillar: 'arts_crafts',
      subCategory: 'Crafts & Drawing',
      mode: 'micro_timer',
      defaultDurationSec: 900,
      galleonReward: 20,
      isMainScrollSlice: true,
      scrollOrder: 6,
      isNonResetMilestone: false,
      milestoneStep: 7,
      archived: false,
      createdAt: 1700000006000,
    },
  
    // 6. 晚间节律养护（非重置累计核心区）
    {
      id: 'task-wellness-diet-protein',
      title: '训练日高蛋白与营养摄入达标',
      pillar: 'wellness',
      subCategory: 'Diet',
      mode: 'quick_check',
      defaultDurationSec: 0,
      galleonReward: 15,
      isMainScrollSlice: true,
      scrollOrder: 7,
      isNonResetMilestone: true,
      milestoneStep: 7,
      archived: false,
      createdAt: 1700000007000,
    },
    {
      id: 'task-wellness-sleep-winddown',
      title: '睡前远离屏幕阅读纸质书与 4-6 腹式呼吸',
      pillar: 'wellness',
      subCategory: 'Sleep',
      mode: 'quick_check',
      defaultDurationSec: 0,
      galleonReward: 15,
      isMainScrollSlice: true,
      scrollOrder: 8,
      isNonResetMilestone: true,
      milestoneStep: 7,
      archived: false,
      createdAt: 1700000008000,
    },
  ];
  
  /** 预设霍格莫德愿望商店商品 */
  const DEFAULT_WISHES: HogsmeadeWish[] = [
    {
      id: 'wish-game-session',
      title: '无负罪感沉浸游戏时光（Spiritfarer / 霍格沃茨之遗 2小时）',
      costGalleons: 120,
      iconName: 'Gamepad2',
      redeemedCount: 0,
      isAvailable: true,
      createdAt: 1700000010000,
    },
    {
      id: 'wish-perler-beads',
      title: '补充一盒新色号 2.6mm MARD 拼豆或手工耗材',
      costGalleons: 200,
      iconName: 'Palette',
      redeemedCount: 0,
      isAvailable: true,
      createdAt: 1700000011000,
    },
    {
      id: 'wish-spicy-feast',
      title: '点一顿心仪的云贵川风味大餐奖励',
      costGalleons: 250,
      iconName: 'Flame',
      redeemedCount: 0,
      isAvailable: true,
      createdAt: 1700000012000,
    },
    {
      id: 'wish-rest-pass',
      title: '彻底放空半日通行证（零计划自由漫步）',
      costGalleons: 400,
      iconName: 'Sparkles',
      redeemedCount: 0,
      isAvailable: true,
      createdAt: 1700000013000,
    },
  ];
  
  /**
   * 首次启动初始化种子数据（幂等设计，多次调用安全）
   */
  export async function initializeSeedDataIfNeeded(): Promise<void> {
    await db.transaction('rw', db.tasks, db.wishes, async () => {
      const taskCount = await db.tasks.count();
      if (taskCount === 0) {
        await db.tasks.bulkAdd(DEFAULT_TASKS);
      }
  
      const wishCount = await db.wishes.count();
      if (wishCount === 0) {
        await db.wishes.bulkAdd(DEFAULT_WISHES);
      }
    });
  }
  
  /**
   * 导出全量本地数据为 JSON 字符串并触发浏览器下载
   */
  export async function exportBackupToJsonFile(): Promise<void> {
    const [tasks, logs, transactions, wishes] = await Promise.all([
      db.tasks.toArray(),
      db.logs.toArray(),
      db.transactions.toArray(),
      db.wishes.toArray(),
    ]);
  
    const payload: RevelioBackupPayload = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      tasks,
      logs,
      transactions,
      wishes,
    };
  
    const jsonStr = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
  
    const now = new Date();
    const dateStamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
  
    const link = document.createElement('a');
    link.href = url;
    link.download = `revelio-1991-backup-${dateStamp}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
  
  /**
   * 从用户上传的 JSON 备份文件恢复数据（带严格结构校验与原子事务保护）
   */
  export async function importBackupFromJsonText(
    rawJsonText: string
  ): Promise<{ importedLogs: number; importedTasks: number }> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJsonText);
    } catch {
      throw new Error('备份文件不是有效的 JSON 格式，已取消恢复以保护现有数据。');
    }
  
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('备份文件内容结构异常。');
    }
  
    const candidate = parsed as Partial<RevelioBackupPayload>;
  
    if (
      candidate.schemaVersion !== 1 ||
      !Array.isArray(candidate.tasks) ||
      !Array.isArray(candidate.logs) ||
      !Array.isArray(candidate.transactions) ||
      !Array.isArray(candidate.wishes)
    ) {
      throw new Error('备份文件缺少必要的数据表或版本不匹配，已中止恢复。');
    }
  
    // 使用读写事务原子清空并写入，任何一步出错都会自动回滚，绝不会半途丢失数据
    await db.transaction(
      'rw',
      [db.tasks, db.logs, db.transactions, db.wishes, db.timerSession],
      async () => {
        await db.tasks.clear();
        await db.logs.clear();
        await db.transactions.clear();
        await db.wishes.clear();
        await db.timerSession.clear();
  
        if (candidate.tasks!.length > 0) {
          await db.tasks.bulkAdd(candidate.tasks!);
        }
        if (candidate.logs!.length > 0) {
          await db.logs.bulkAdd(candidate.logs!);
        }
        if (candidate.transactions!.length > 0) {
          await db.transactions.bulkAdd(candidate.transactions!);
        }
        if (candidate.wishes!.length > 0) {
          await db.wishes.bulkAdd(candidate.wishes!);
        }
      }
    );
  
    return {
      importedTasks: candidate.tasks.length,
      importedLogs: candidate.logs.length,
    };
  }