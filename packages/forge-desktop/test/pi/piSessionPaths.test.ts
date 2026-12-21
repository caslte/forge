/**
 * 会话 cwd 三级解析单测（契约 §1.1 / §8.2 B1）。
 *
 * 顺序：workDir → projectPath → free-workspace。群话题/Bot 单聊 `projectPath=null`，
 * cwd 只能来自 `workDir`；只认 projectPath 会让群话题跑在 free-workspace。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resolveFreeWorkspaceDir, resolveSessionCwd } from '../../src/pi/piSessionPaths.ts';

const AGENT_DIR = path.join('C:', 'tmp', 'forge-agent');

test('U-CWD-001 workDir 优先于 projectPath（群话题）', () => {
  const cwd = resolveSessionCwd({ workDir: 'C:/proj/group', projectPath: null }, AGENT_DIR);
  assert.equal(cwd, 'C:/proj/group');
});

test('U-CWD-002 workDir 与 projectPath 同时存在时 workDir 胜出', () => {
  const cwd = resolveSessionCwd({ workDir: 'C:/proj/work', projectPath: 'C:/proj' }, AGENT_DIR);
  assert.equal(cwd, 'C:/proj/work');
});

test('U-CWD-003 空串/空白 workDir 视为未设置，回落 projectPath', () => {
  for (const workDir of ['', '   ', null, undefined]) {
    const cwd = resolveSessionCwd({ workDir, projectPath: 'C:/proj' }, AGENT_DIR);
    assert.equal(cwd, 'C:/proj', `workDir=${JSON.stringify(workDir)} 应回落 projectPath`);
  }
});

test('U-CWD-004 两者都为空 → free-workspace 专用目录', () => {
  const expected = resolveFreeWorkspaceDir(AGENT_DIR);
  assert.equal(resolveSessionCwd({ workDir: null, projectPath: null }, AGENT_DIR), expected);
  assert.equal(resolveSessionCwd({}, AGENT_DIR), expected);
  assert.equal(resolveSessionCwd(null, AGENT_DIR), expected);
  assert.equal(resolveSessionCwd(undefined, AGENT_DIR), expected);
});

test('U-CWD-005 free-workspace 与 agent 目录同级（<userData>/free-workspace）', () => {
  const freeWorkspace = resolveFreeWorkspaceDir(AGENT_DIR);
  assert.equal(freeWorkspace, path.join(path.dirname(AGENT_DIR), 'free-workspace'));
});
