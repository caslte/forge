/**
 * 斜杠命令要不要在聊天里留一条气泡（2026-11-03，第三版）。
 *
 * 前两版都偏了：
 * - 第一版：所有命令都补气泡 → 点「暂停/恢复/清除」时聊天里多出一条 `Goal pause`，
 *   还挂一个等不到回复的"正在思考"（用户："都会停止和恢复，都会有这种黄色的提示，这不对"）。
 * - 第二版：所有命令都不补气泡 → 连 `/goal 循环1-5` 这条**启动记录**也没了，
 *   聊天从助手第一句话直接开始（用户："这次用户起来跑都没了"）。
 *
 * 正确的分界线不是「是不是命令」，而是**这条命令有没有承载用户意图**：
 * - `/goal <目标>` / `/goal edit <目标>`：用户在这一轮**表达了要做什么**，
 *   是这次工作的起点，必须留痕（渲染成带 Goal 标记的命令气泡）。
 * - `/goal pause|resume|clear`：纯粹的控制动作，用户没有表达任何新意图，
 *   只走横幅通知（对齐 DSH：命令是命令，不混进对话）。
 * - 其它斜杠命令（`/compact` 等）：维持原样留气泡 —— 不在本次范围内改变既有行为。
 */

/** 纯控制类 goal 子命令（不带目标正文） */
const GOAL_CONTROL_SUBCOMMANDS = ['pause', 'resume', 'clear', 'status', 'stop'] as const;

/**
 * 该输入是否只承载"控制动作"（不需要在聊天里留气泡）。
 *
 * @param text 用户输入
 * @returns true = 纯控制命令，不补气泡
 */
export function isSilentControlCommand(text: string): boolean {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (!t.startsWith('/')) return false;

  // 取命令名（`/goal` 或 `/skill:xxx` 这类都按第一个空白切）
  const body = t.slice(1);
  const spaceIdx = body.search(/\s/);
  const name = (spaceIdx === -1 ? body : body.slice(0, spaceIdx)).toLowerCase();
  if (name !== 'goal') return false;

  // 无参数的裸 `/goal` 是查询/菜单，同样不需要气泡
  if (spaceIdx === -1) return true;

  const arg = body.slice(spaceIdx).trim().toLowerCase();
  if (arg === '') return true;

  // `edit` 单独列出来（2026-11-03 用户裁定）：**编辑目标是改同一实体的属性**，
  // 不是发起新工作。留在聊天里会读成"开了第二个目标"，且把 `/goal edit` 这种
  // 机器协议文本暴露给用户。所以它和 pause/resume/clear 一样静默，
  // 只更新标记 + 弹横幅。
  const firstWord = arg.split(/\s+/)[0] ?? '';
  const isEdit = firstWord === 'edit';
  if (isEdit) return true;
  if (!GOAL_CONTROL_SUBCOMMANDS.includes(firstWord as (typeof GOAL_CONTROL_SUBCOMMANDS)[number])) {
    return false;
  }
  // `/goal pause 顺手把测试跑了` 这种带正文的，是意图表达，仍要留气泡
  return arg === firstWord;
}
