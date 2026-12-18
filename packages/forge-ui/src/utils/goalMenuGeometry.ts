/**
 * 目标浮窗的垂直几何（纯函数，可单测）。
 *
 * **为什么单独抽出来**：浮窗的位置曾经写死成一个像素值（`bottom: calc(100% + 105px)`），
 * 而触发器（目标标记 / 「+」圆钮）是**钉在输入框底边**的 —— 输入框高度一变
 * （用户拖 `.cb-resize`、正文自动增高），「触发器底边 → 输入框上沿」这段距离
 * 就跟着变，写死的偏移必然漂：浮窗压进输入区、盖住正文。
 *
 * 正确的口径是**相对输入框**而不是相对某个像素：
 *
 *     浮窗底边 = 输入框卡片上沿 − 间隙
 *     抬升量（相对触发器底边）= 触发器底边 − 输入框卡片上沿 + 间隙
 *
 * 这条公式只依赖两个实时量，天然跟着输入框高度走。
 */

/** 浮窗底边与输入框卡片上沿之间的间隙（px）：贴在外侧，看得见留白又不飘太远 */
export const GOAL_MENU_GAP = 8;

/**
 * 浮窗相对触发器的垂直抬升量（px）—— 直接写进浮窗 inline style 的 `bottom`。
 *
 * 绝对定位里 `bottom` 的语义是「浮窗底边距定位参照盒底边的距离」，
 * 所以要抬得越高，`bottom` 越大。
 *
 * @param anchorBottom 触发器（定位参照盒）的底边（视口坐标）
 * @param boxTop 输入框卡片的上沿（视口坐标）
 * @param gap 浮窗与卡片上沿之间的间隙（px）
 * @returns 抬升量（px）；输入框上沿跑到触发器之上（布局异常）时返回 0
 */
export function computeGoalMenuLift(
  anchorBottom: number,
  boxTop: number,
  gap: number = GOAL_MENU_GAP,
): number {
  // 输入框上沿高于触发器底边 = 布局异常（参照盒找错了），
  // 此时返回 0 而不是负数：负的 bottom 会把浮窗推到触发器下方。
  return Math.max(0, Math.round(anchorBottom - boxTop) + gap);
}

/**
 * 浮窗底边与输入框卡片上沿之间的实际间隙（px，正数表示浮窗在卡片外侧）。
 *
 * 用于自检与单测：无论输入框多高，这个值都应恒等于 gap。
 */
export function goalMenuGap(
  anchorBottom: number,
  boxTop: number,
  lift: number,
): number {
  // 浮窗底边 = 触发器底边 − 抬升量；间隙 = 卡片上沿 − 浮窗底边
  return boxTop - (anchorBottom - lift);
}
