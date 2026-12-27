import { describe, expect, it } from 'vitest';
import { syncErrorAdvice } from './syncFeedback';

describe('school sync recovery guidance', () => {
  it('offers a specific next step without discarding the original failure', () => {
    expect(syncErrorAdvice('请输入验证码完成登录')).toContain('完成验证');
    expect(syncErrorAdvice('登录会话过期')).toContain('重新登录');
    expect(syncErrorAdvice('官网课程缺少周次')).toContain('周次');
    expect(syncErrorAdvice('network timeout')).toContain('网络');
    expect(syncErrorAdvice('未知错误')).toContain('学校连接');
  });
});
