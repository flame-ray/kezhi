#[cfg(target_os = "android")]
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, Runtime,
};

#[cfg(target_os = "android")]
struct MemberSync<R: Runtime>(PluginHandle<R>);

#[cfg(target_os = "android")]
pub(crate) async fn fetch_saved_schedule(
    app: tauri::AppHandle,
    account: String,
    year: u16,
    semester: u8,
) -> Result<serde_json::Value, String> {
    let result: serde_json::Value = tauri::async_runtime::spawn_blocking(move || {
        app.state::<MemberSync<tauri::Wry>>().0.run_mobile_plugin("refreshSavedSchedule", serde_json::json!({
            "schoolId": "ndnu", "accountId": account, "academicYear": year, "semester": semester
        })).map_err(|_| "本地安全登录未完成，请重新打开学校登录页".to_string())
    }).await.map_err(|_| "本地安全登录未完成，请稍后重试".to_string())??;
    if let Some(rows) = result.get("rows").filter(|rows| rows.is_array()) {
        return Ok(rows.clone());
    }
    Err(
        match result.get("failure").and_then(|value| value.as_str()) {
            Some("credentials") => "尚未保存本地账号密码，请进入学校登录并勾选自动保存",
            Some("cooldown") => "该账号正在检查或刚刚尝试登录，请至少 60 秒后再刷新",
            Some("verify") => "自动登录需要人工处理，请检查账号密码或在学校页面完成验证码",
            Some("invalid") => "该学校或学期暂不支持自动登录刷新",
            _ => "自动登录刷新未完成，请检查网络后重试；原课表未修改",
        }
        .into(),
    )
}

#[tauri::command]
pub(crate) async fn configure_member_sync(
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    {
        let path = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("kezhi.sqlite3");
        tauri::async_runtime::spawn_blocking(move || {
            app.state::<MemberSync<tauri::Wry>>()
                .0
                .run_mobile_plugin("configure", serde_json::json!({"databasePath":path}))
                .map_err(|_| "无法注册每日后台检查".to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(serde_json::json!({"scheduled":false}))
    }
}

#[tauri::command]
pub(crate) async fn check_member_sync(
    app: tauri::AppHandle,
    member_id: String,
) -> Result<(), String> {
    if member_id.is_empty() || member_id.len() > 100 {
        return Err("成员标识无效".into());
    }
    #[cfg(target_os = "android")]
    {
        let path = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("kezhi.sqlite3");
        tauri::async_runtime::spawn_blocking(move || {
            app.state::<MemberSync<tauri::Wry>>()
                .0
                .run_mobile_plugin::<()>(
                    "check",
                    serde_json::json!({"databasePath":path,"memberId":member_id}),
                )
                .map_err(|_| "检查未完成，请稍后重试".to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, member_id);
        Err("后台自动登录目前仅支持 Android".into())
    }
}

#[cfg(target_os = "android")]
pub(crate) fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("member-sync")
        .setup(|app, api| {
            app.manage(MemberSync(api.register_android_plugin(
                "app.kezhi.android",
                "MemberSyncPlugin",
            )?));
            Ok(())
        })
        .build()
}
