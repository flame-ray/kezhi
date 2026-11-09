// Called only by the native saved-connection refresh. Never used by selection tools.
(function (credentials, submit) {
  const visible = node => node && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
  const clean = value => String(value || '').replace(/\s+/g, '').trim();
  const hostMatches = location.protocol === 'https:' && location.hostname.toLowerCase() === credentials.host && (!location.port || location.port === '443');
  const passwords = Array.from(document.querySelectorAll('input[type="password"]')).filter(visible);
  if (!passwords.length) return JSON.stringify({ state: 'no-login' });
  if (!hostMatches) return JSON.stringify({ state: 'origin' });
  if (passwords.length !== 1 || passwords[0].autocomplete === 'new-password') return JSON.stringify({ state: 'unknown' });
  const password = passwords[0], scope = password.form || document;
  const inputs = Array.from(scope.querySelectorAll('input')).filter(visible);
  const challenge = inputs.some(input => /captcha|verify|verification|yzm|sms|otp|验证码|动态码|短信|口令/i.test([input.name, input.id, input.placeholder, input.autocomplete].join(' ')));
  const challengeWidget = Array.from(document.querySelectorAll('iframe[src*="captcha"], [class*="captcha"], [id*="captcha"], [class*="geetest"], [id*="geetest"]')).some(visible);
  if (challenge || challengeWidget) return JSON.stringify({ state: 'verification' });
  const users = inputs.filter(input => ['', 'text', 'email', 'tel'].includes((input.getAttribute('type') || '').toLowerCase()));
  const user = users.find(input => /user|account|login|student|学号|用户名|账号|^xh$/i.test([input.name, input.id, input.placeholder, input.autocomplete].join(' '))) || (users.length === 1 ? users[0] : null);
  if (!user) return JSON.stringify({ state: 'unknown' });
  if (!credentials.username || !credentials.password) return JSON.stringify({ state: 'credentials' });
  const buttons = Array.from(scope.querySelectorAll('button,input[type="submit"],input[type="button"],a[role="button"]')).filter(visible);
  const button = buttons.find(node => /^(登录|安全登录|登录系统|统一身份认证登录|signin|login)$/i.test(clean(node.innerText || node.value || node.getAttribute('aria-label'))));
  if (!button || button.disabled) return JSON.stringify({ state: 'unknown' });
  const form = button.form || password.form;
  if (form) {
    let destination;
    try { destination = new URL((button.hasAttribute('formaction') ? button.formAction : form.action) || location.href, location.href); } catch { return JSON.stringify({ state: 'origin' }); }
    if (destination.origin !== location.origin || destination.username || destination.password) return JSON.stringify({ state: 'origin' });
    // A native form GET would expose the password in a URL. Script-only buttons are allowed.
    if ((button.type || '').toLowerCase() !== 'button' && String((button.hasAttribute('formmethod') ? button.formMethod : form.method) || 'get').toLowerCase() !== 'post') return JSON.stringify({ state: 'unknown' });
  }
  // Classify the login action before exposing saved values to the page or consuming an attempt.
  if (!submit || window.__kezhiSavedLoginSubmitted) return JSON.stringify({ state: 'waiting' });
  const setValue = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(input, value); else input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  setValue(user, credentials.username);
  setValue(password, credentials.password);
  window.__kezhiSavedLoginSubmitted = true;
  button.click();
  return JSON.stringify({ state: 'submitted' });
})
