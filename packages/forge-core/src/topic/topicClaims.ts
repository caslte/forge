/**
 * 文件认领表（FORGE-016 / P4a，契约 §1.2 / §2.1）。
 *
 * 语义（契约已定死，实现只做纯函数）：
 * - `claims` 入参可缺省：**不传 = 不认领、也不做冲突检查**（纯派活）；传了才校验。
 * - 处理顺序：① 冲突检查——任一 `path` 已被**其它** botId 认领 → 1010（带 `conflicts`），
 *   **不派活、不改认领表**；② 无冲突则合并进 `topics.claims`（同 bot 重复认领忽略、
 *   同 bot 已有条目更新 `claimedAt`）；③ 再 spawn。
 * - 路径比对：先 `path.normalize` 再统一小写（Windows 不区分大小写），
 *   否则 `a/b.ts` 与 `a\b.ts` 会被当成两个文件。
 * - 释放：该 Bot 在话题内的**最后一个** queued/running run 进入任一终态时才释放它的条目
 *   （契约 2026-12-22 修订：同 Bot 可能有多条在途 run，提前释放会误删别人在用的认领）。
 *
 * 纯函数 + 无 IO，便于单测（U-P4-CLAIM）。
 */
import path from 'node:path';
import type { TopicClaim } from '../types/forge-store.ts';

/** 认领冲突项 */
export interface ClaimConflict {
  /** 冲突的路径（已归一） */
  path: string;
  /** 已被谁认领 */
  botId: string;
  /** 本次想认领的 Bot（docs/api/14 的 1010 信封口径） */
  requestedBy: string;
}

/** 认领入参 */
export interface ClaimInput {
  botId: string;
  paths: string[];
}

/**
 * 路径归一：normalize 后统一小写（比对用）。
 *
 * 只做**比对**用，不回写原串（表里存用户写的原路径，便于回显）。
 */
export function normalizeClaimPath(value: string): string {
  return path.normalize(value.trim()).toLowerCase();
}

/**
 * 冲突检查：任一路径已被**其它** botId 认领即为冲突。
 *
 * @param existing 表内已有认领
 * @param inputs 本次认领入参
 * @returns 冲突列表（空 = 无冲突）
 */
export function detectClaimConflicts(
  existing: readonly TopicClaim[],
  inputs: readonly ClaimInput[],
): ClaimConflict[] {
  const conflicts: ClaimConflict[] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    for (const raw of input.paths) {
      const norm = normalizeClaimPath(raw);
      if (norm === '') continue;
      for (const claim of existing) {
        if (claim.botId === input.botId) continue; // 自己认领的不算冲突
        if (normalizeClaimPath(claim.path) !== norm) continue;
        const key = `${norm}::${claim.botId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        conflicts.push({ path: norm, botId: claim.botId, requestedBy: input.botId });
      }
    }
  }
  return conflicts;
}

/**
 * 合并认领：同 bot 重复认领忽略、同 bot 已有条目更新 `claimedAt`。
 *
 * @param existing 表内已有认领
 * @param inputs 本次认领入参
 * @param nowIso 认领时间（ISO8601）
 * @returns 合并后的完整认领表
 */
export function mergeClaims(
  existing: readonly TopicClaim[],
  inputs: readonly ClaimInput[],
  nowIso: string,
): TopicClaim[] {
  const out: TopicClaim[] = [...existing];
  for (const input of inputs) {
    for (const raw of input.paths) {
      const trimmed = raw.trim();
      if (trimmed === '') continue;
      const norm = normalizeClaimPath(trimmed);
      const idx = out.findIndex(
        (c) => c.botId === input.botId && normalizeClaimPath(c.path) === norm,
      );
      if (idx >= 0) {
        // 同 bot 已有条目：只更新认领时间
        out[idx] = { ...out[idx]!, claimedAt: nowIso };
      } else {
        out.push({ path: trimmed, botId: input.botId, claimedAt: nowIso });
      }
    }
  }
  return out;
}

/**
 * 释放某 Bot 的认领条目（该 Bot 在话题内已无其它 queued/running run 时才调）。
 *
 * @param existing 表内已有认领
 * @param botId 待释放的 Bot
 * @returns 释放后的认领表
 */
export function releaseClaims(existing: readonly TopicClaim[], botId: string): TopicClaim[] {
  return existing.filter((c) => c.botId !== botId);
}
