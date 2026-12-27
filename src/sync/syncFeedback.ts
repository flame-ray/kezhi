/** Keep the original error visible; add a concrete next action without guessing success. */
export function syncErrorAdvice(error: string): string {
  if (/验证码|二次验证|额外验证|人工|扫码|多因素/i.test(error)) return '请打开“管理学校连接”，在学校页面完成验证后再检查。';
  if (/登录|密码|账号|会话|cookie|credential/i.test(error)) return '请打开“管理学校连接”，核对账号并重新登录后再检查。';
  if (/周次|课表页|无法完整识别|没有读取|未读取/i.test(error)) return '请在“管理学校连接”中打开学校课表页，核对课程和周次后重新导入。';
  if (/网络|超时|无法连接|连接失败|network|timed?\s*out|failed to fetch|enotfound/i.test(error)) return '请检查网络和学校系统是否可访问，然后点击“立即检查官网”重试。';
  return '请检查学校连接；问题解决后可点击“立即检查官网”重试。';
}
