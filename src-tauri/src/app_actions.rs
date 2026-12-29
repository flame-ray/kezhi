#[cfg(target_os = "android")]
use tauri::{plugin::{Builder, PluginHandle, TauriPlugin}, Manager, Runtime};

#[cfg(target_os = "android")]
struct AppActions<R: Runtime>(PluginHandle<R>);

#[cfg(target_os = "android")]
pub(crate) async fn android_update_action(
    app: tauri::AppHandle,
    command: &'static str,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppActions<tauri::Wry>>().0
            .run_mobile_plugin(command, payload)
            .map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn update_reminders(app: tauri::AppHandle, action: String) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    { android_update_action(app, "updateReminders", serde_json::json!({ "action": action })).await }
    #[cfg(not(target_os = "android"))]
    { let _ = (app, action); Err("后台版本提醒仅支持 Android".into()) }
}

#[tauri::command]
pub(crate) async fn start_app_update(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin::<()>("startAppUpdate", ()).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Err("应用内更新目前仅支持 Android".into()) }
}
#[tauri::command]
pub(crate) async fn read_app_update(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin("readAppUpdate", ()).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Err("应用内更新目前仅支持 Android".into()) }
}
#[tauri::command]
pub(crate) async fn cancel_app_update(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin::<()>("cancelAppUpdate", ()).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Err("应用内更新目前仅支持 Android".into()) }
}
#[tauri::command]
pub(crate) async fn install_app_update(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin("installAppUpdate", ()).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Err("应用内更新目前仅支持 Android".into()) }
}
#[tauri::command]
pub(crate) async fn open_update_install_settings(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin::<()>("openUpdateInstallSettings", ()).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Err("应用内更新目前仅支持 Android".into()) }
}

#[tauri::command]
pub(crate) async fn read_course_widget_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin("readCourseWidgetStatus", ()).map_err(|error| error.to_string())).await.map_err(|error| error.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Err("桌面小组件仅支持 Android".into()) }
}

#[tauri::command]
pub(crate) async fn configure_course_widget(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin::<()>("configureCourseWidget", ()).map_err(|error| error.to_string())).await.map_err(|error| error.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Err("桌面小组件仅支持 Android".into()) }
}

#[tauri::command]
pub(crate) async fn read_widget_navigation(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin("readWidgetNavigation", ()).map_err(|error| error.to_string())).await.map_err(|error| error.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Ok(serde_json::json!({"pending":null})) }
}

#[tauri::command]
pub(crate) async fn acknowledge_widget_navigation(app: tauri::AppHandle, content: String) -> Result<(), String> {
    if content.len() > 128 { return Err("跳转标记无效".into()); }
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin::<()>("acknowledgeWidgetNavigation", serde_json::json!({"content":content})).map_err(|error| error.to_string())).await.map_err(|error| error.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = (app, content); Ok(()) }
}

#[tauri::command]
pub(crate) async fn return_to_home(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin::<()>("goHome", ()).map_err(|error| error.to_string())).await.map_err(|error| error.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Err("仅 Android 支持返回桌面".into()) }
}

#[tauri::command]
pub(crate) async fn save_exam_calendar(app: tauri::AppHandle, content: String) -> Result<serde_json::Value, String> {
    if content.len() > 4 * 1024 * 1024 || !content.starts_with("BEGIN:VCALENDAR\r\n") || !content.ends_with("END:VCALENDAR\r\n") { return Err("考试日历内容格式或大小无效".into()); }
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin("saveExamCalendar", serde_json::json!({"content":content})).map_err(|error| error.to_string())).await.map_err(|error| error.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Err("请使用文件下载导出日历".into()) }
}

#[tauri::command]
pub(crate) async fn export_share_card(app: tauri::AppHandle, content: String, share: bool) -> Result<serde_json::Value, String> {
    if content.len() > 16 * 1024 * 1024 || !content.starts_with("iVBORw0KGgo") { return Err("图片格式或大小无效".into()); }
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin("exportShareCard", serde_json::json!({"content":content,"share":share})).map_err(|error| error.to_string())).await.map_err(|error| error.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = (app, content, share); Err("请使用浏览器下载图片".into()) }
}

#[cfg(target_os = "android")]
pub(crate) fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("app-actions").setup(|app, api| {
        let handle = api.register_android_plugin("app.kezhi.android", "AppActionsPlugin")?;
        app.manage(AppActions(handle));
        Ok(())
    }).build()
}

#[tauri::command]
pub(crate) async fn sync_course_widget(app: tauri::AppHandle, content: String) -> Result<(), String> {
    if content.len() > 4 * 1024 * 1024 { return Err("小组件数据过大".into()); }
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin::<()>("syncCourseWidget", serde_json::json!({"content":content})).map_err(|error| error.to_string())).await.map_err(|error| error.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = (app, content); Err("桌面小组件仅支持 Android".into()) }
}

#[tauri::command]
pub(crate) async fn pin_course_widget(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    { tauri::async_runtime::spawn_blocking(move || app.state::<AppActions<tauri::Wry>>().0.run_mobile_plugin::<bool>("pinCourseWidget", ()).map_err(|error| error.to_string())).await.map_err(|error| error.to_string())? }
    #[cfg(not(target_os = "android"))]
    { let _ = app; Err("桌面小组件仅支持 Android".into()) }
}
