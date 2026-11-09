//! A fresh, read-only timetable visit using the saved account's WebView2 profile.
//! Login submission is the only automatic write and uses the shared explicit-login script.
use std::collections::{HashMap, HashSet};
use std::sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{webview::PageLoadEvent, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const LOGIN_SCRIPT: &str = include_str!("../gen/android/app/src/main/assets/kezhi-saved-login.js");
static ACTIVE: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static ATTEMPTS: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();

struct AccountGuard(String);
impl AccountGuard {
    fn acquire(identity: String) -> Result<Self, String> {
        let mut active = ACTIVE.get_or_init(Default::default).lock().map_err(|_| "无法开始学校连接")?;
        if !active.insert(identity.clone()) { return Err("此账号正在刷新，请稍候".into()); }
        Ok(Self(identity))
    }
}
impl Drop for AccountGuard {
    fn drop(&mut self) { if let Ok(mut active) = ACTIVE.get_or_init(Default::default).lock() { active.remove(&self.0); } }
}
struct HiddenWindow(WebviewWindow);
impl Drop for HiddenWindow { fn drop(&mut self) { let _ = self.0.destroy(); } }

pub(crate) async fn refresh(
    app: &tauri::AppHandle,
    request: &crate::SchoolLoginRequest,
    schedule_url: Option<&str>,
) -> Result<serde_json::Value, String> {
    let app = app.clone();
    let request = request.clone();
    let schedule_url = schedule_url.map(str::to_owned);
    tauri::async_runtime::spawn_blocking(move || run(&app, &request, schedule_url.as_deref()))
        .await.map_err(|_| "学校连接已中断，请重新刷新".to_string())?
}

fn run(app: &tauri::AppHandle, request: &crate::SchoolLoginRequest, schedule_url: Option<&str>) -> Result<serde_json::Value, String> {
    let site = crate::resolve_login_site(request)?;
    let login = crate::checked_login_site_url(&site)?;
    if login.port_or_known_default() != Some(443) { return Err("此登录端口需在学校浏览器中手动确认".into()); }
    let account = crate::checked_identifier(&request.account_id, "账号")?;
    let identity = crate::credential_vault::validate_key(&request.school_id, &account)?;
    let _guard = AccountGuard::acquire(identity.clone())?;
    let start = checked_page(&login, schedule_url.unwrap_or(login.as_str()))?;
    ensure_browser_closed(app, request)?;
    let data_directory = app.path().app_data_dir().map_err(|_| "无法打开本机学校会话")?
        .join("webview-sessions").join(&site.id).join(&account);
    std::fs::create_dir_all(&data_directory).map_err(|_| "无法保存本机学校会话")?;
    let loaded = Arc::new(AtomicBool::new(false));
    let blocked = Arc::new(AtomicBool::new(false));
    let loading_flag = loaded.clone();
    let navigation_flag = blocked.clone();
    let login_origin = login.clone();
    let window = HiddenWindow(WebviewWindowBuilder::new(app, format!("saved-refresh-{}-{}", site.id, account), WebviewUrl::External(start.clone()))
        .title("课织 · 刷新已保存课表")
        .inner_size(1100.0, 760.0).visible(false).data_directory(data_directory)
        .on_navigation(move |url| {
            let allowed = checked_page(&login_origin, url.as_str()).is_ok();
            if !allowed { navigation_flag.store(true, Ordering::SeqCst); }
            allowed
        })
        .on_page_load(move |_, event| loading_flag.store(event.event() == PageLoadEvent::Finished, Ordering::SeqCst))
        .build().map_err(|_| "无法打开已保存学校会话，请关闭学校浏览器后重试")?);
    let began = Instant::now();
    let mut submitted_at = None;
    let mut redirected_after_login = false;
    let mut visited = HashSet::from([start.to_string()]);
    let mut last_navigation = Instant::now();
    while began.elapsed() < Duration::from_secs(45) {
        std::thread::sleep(Duration::from_millis(500));
        ensure_browser_closed(app, request)?;
        if blocked.load(Ordering::SeqCst) { return Err("学校跳转到了其他认证网站，请打开已保存连接完成验证".into()); }
        if !loaded.load(Ordering::SeqCst) || last_navigation.elapsed() < Duration::from_millis(700) { continue; }
        let page = window.0.url().map_err(|_| "学校页面已关闭")?;
        checked_page(&login, page.as_str())?;
        let state = evaluate(&window.0, "JSON.stringify({password:Array.from(document.querySelectorAll('input[type=\"password\"]')).some(n=>n.getClientRects().length>0),ready:document.readyState})")?;
        if !loaded.load(Ordering::SeqCst) || window.0.url().ok().as_ref() != Some(&page) { continue; }
        if state.get("ready").and_then(|v| v.as_str()) != Some("complete") { continue; }
        if state.get("password").and_then(|v| v.as_bool()) == Some(true) {
            if let Some(at) = submitted_at {
                if Instant::now().duration_since(at) > Duration::from_secs(12) { return Err("自动登录未成功，请打开已保存连接检查密码或验证；原课表未修改".into()); }
                continue;
            }
            let credential = crate::credential_vault::load(&identity).map_err(|_| "无法读取本机密码，请在学校连接中重新保存")?
                .ok_or("此连接尚未保存账号密码，请在管理学校连接中补充一次")?;
            let payload = serde_json::json!({"host":login.host_str().unwrap_or_default(),"username":credential.username,"password":credential.password});
            let probe = evaluate(&window.0, &format!("{}({},false)", LOGIN_SCRIPT, payload))?;
            if !loaded.load(Ordering::SeqCst) || window.0.url().ok().as_ref() != Some(&page) { continue; }
            match probe.get("state").and_then(|v| v.as_str()) {
                Some("verification") => return Err("学校要求验证码或短信验证，请打开已保存连接处理；网址账号无需重填".into()),
                Some("waiting") => {},
                Some("no-login") => continue,
                _ => return Err("此登录表单不能自动确认，请打开已保存连接继续".into()),
            }
            reserve_attempt(&identity)?;
            // The actual script repeats origin, password-form and button checks immediately before clicking.
            let result = evaluate(&window.0, &format!("{}({},true)", LOGIN_SCRIPT, payload))?;
            submitted_at = Some(Instant::now());
            if result.get("state").and_then(|v| v.as_str()) != Some("submitted") { return Err("未找到明确的登录按钮，请打开已保存连接继续".into()); }
            continue;
        }
        if let Some(snapshot) = crate::collect_schedule_snapshot(&window.0)
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok()) {
            if has_schedule(&snapshot) {
                if !loaded.load(Ordering::SeqCst) || window.0.url().ok().as_ref() != Some(&page) { continue; }
                let source = snapshot.get("pageUrl").and_then(|v| v.as_str()).ok_or("课表来源无效")?;
                checked_page(&login, source)?;
                return Ok(snapshot);
            }
        }
        if submitted_at.is_some() && !redirected_after_login && schedule_url.is_some() && page != start {
            redirected_after_login = true;
            loaded.store(false, Ordering::SeqCst);
            last_navigation = Instant::now();
            window.0.navigate(start.clone()).map_err(|_| "无法重新打开已保存课表页")?;
            continue;
        }
        let link = evaluate(&window.0, r#"(() => { const a=Array.from(document.querySelectorAll('a[href]')).find(a=>/^(我的课表|学生课表|个人课表|课表查询|查询课表|周课表|学期课表|课表)$/.test((a.innerText||'').replace(/\s+/g,''))); return JSON.stringify({url:a ? a.href : ''}); })()"#)?;
        if let Some(next) = link.get("url").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            if visited.len() < 5 && !visited.contains(next) {
                let url = checked_page(&login, next)?;
                visited.insert(next.to_owned());
                loaded.store(false, Ordering::SeqCst);
                last_navigation = Instant::now();
                window.0.navigate(url).map_err(|_| "无法打开学校课表页面")?;
                continue;
            }
        }
        if last_navigation.elapsed() > Duration::from_secs(15) { return Err("没有读到课表，请打开已保存连接进入实际课表页并导入一次，之后可一键刷新".into()); }
    }
    Err("学校刷新超时，请检查网络或通过已保存连接完成验证；原课表未修改".into())
}

fn checked_page(login: &tauri::Url, raw: &str) -> Result<tauri::Url, String> {
    let page = tauri::Url::parse(raw).map_err(|_| "课表页面网址无效")?;
    if raw.len() > 2048 || page.scheme() != "https" || page.origin() != login.origin() || !page.username().is_empty() || page.password().is_some() {
        return Err("课表页面与已保存的学校网站不一致，请重新绑定".into());
    }
    Ok(page)
}

fn ensure_browser_closed(app: &tauri::AppHandle, request: &crate::SchoolLoginRequest) -> Result<(), String> {
    let base = format!("school-login-{}-{}", request.school_id, request.account_id);
    if [base.clone(), format!("{base}-page")].iter().any(|label| app.get_webview_window(label).is_some_and(|w| w.is_visible().unwrap_or(true))) {
        return Err("请先关闭此账号的学校浏览器，再点击更新课表".into());
    }
    Ok(())
}

fn reserve_attempt(identity: &str) -> Result<(), String> {
    let mut attempts = ATTEMPTS.get_or_init(Default::default).lock().map_err(|_| "无法开始安全登录")?;
    attempts.retain(|_, time| time.elapsed() < Duration::from_secs(60));
    if attempts.contains_key(identity) { return Err("此账号刚刚尝试登录，请至少 60 秒后刷新".into()); }
    attempts.insert(identity.into(), Instant::now());
    Ok(())
}

fn evaluate(window: &WebviewWindow, script: &str) -> Result<serde_json::Value, String> {
    crate::collect_snapshot_script(window, script)
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .ok_or_else(|| "学校页面读取中断，请稍后刷新".into())
}

fn has_schedule(snapshot: &serde_json::Value) -> bool {
    snapshot.get("tables").and_then(|v| v.as_array()).is_some_and(|tables| tables.iter().any(|table| {
        let Some(rows) = table.get("rows").and_then(|v| v.as_array()) else { return false };
        if rows.len() < 2 { return false; }
        let text = rows.iter().map(|row| row.to_string()).collect::<String>();
        ["星期", "周一", "周二", "课程名称", "课程名", "上课时间", "节次", "教学周"].iter().any(|word| text.contains(word))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_saved_https_origin_is_eligible() {
        let login = tauri::Url::parse("https://school.example.edu/login").unwrap();
        assert!(checked_page(&login, "https://school.example.edu/schedule?term=1").is_ok());
        for page in ["http://school.example.edu/schedule", "https://other.example.edu/schedule", "https://school.example.edu:8443/schedule", "https://user:secret@school.example.edu/schedule", "javascript:alert(1)"] {
            assert!(checked_page(&login, page).is_err());
        }
    }
    #[test]
    fn read_requires_timetable_rows_not_an_empty_cached_result() {
        assert!(!has_schedule(&serde_json::json!({"tables":[]})));
        assert!(!has_schedule(&serde_json::json!({"tables":[{"rows":[["用户名"],["登录"]]}]})));
        assert!(has_schedule(&serde_json::json!({"tables":[{"rows":[["节次","周一"],["1","数学"]]}]})));
    }
    #[test]
    fn account_guard_releases_after_failure() {
        let guard = AccountGuard::acquire("test-school.test-account".into()).unwrap();
        assert!(AccountGuard::acquire("test-school.test-account".into()).is_err());
        drop(guard);
        assert!(AccountGuard::acquire("test-school.test-account".into()).is_ok());
    }
    #[test]
    fn login_throttle_is_per_account() {
        assert!(reserve_attempt("test-school.one").is_ok());
        assert!(reserve_attempt("test-school.one").is_err());
        assert!(reserve_attempt("test-school.two").is_ok());
    }
}
