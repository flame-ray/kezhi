use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, Runtime,
};

const PLUGIN_NAME: &str = "school-login";
const ANDROID_PACKAGE: &str = "app.kezhi.android";
const ANDROID_CLASS: &str = "SchoolLoginPlugin";

pub(crate) struct AndroidSchoolLogin<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OpenRequest<'a> {
    pub(crate) url: &'a str,
    pub(crate) allowed_host: &'a str,
    pub(crate) school_id: &'a str,
    pub(crate) account_id: &'a str,
    pub(crate) mode: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RefreshRequest<'a> {
    pub(crate) url: &'a str,
    pub(crate) allowed_host: &'a str,
    pub(crate) school_id: &'a str,
    pub(crate) account_id: &'a str,
    pub(crate) mode: &'a str,
    pub(crate) schedule_url: Option<&'a str>,
    pub(crate) academic_year: u16,
    pub(crate) semester: u8,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NativeRefreshResult {
    pub(crate) page_snapshot: String,
    pub(crate) current_url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NativeLoginStatus {
    pub(crate) window_open: bool,
    pub(crate) authenticated: bool,
    #[serde(default)]
    pub(crate) cookie_header: String,
    #[serde(default)]
    pub(crate) user_agent: String,
    #[serde(default)]
    pub(crate) account_id: String,
    #[serde(default)]
    pub(crate) school_id: String,
    #[serde(default)]
    pub(crate) mode: String,
    #[serde(default)]
    pub(crate) current_url: String,
    #[serde(default)]
    pub(crate) page_snapshot: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CredentialKeyRequest<'a> {
    pub(crate) school_id: &'a str,
    pub(crate) account_id: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SaveCredentialRequest<'a> {
    pub(crate) school_id: &'a str,
    pub(crate) account_id: &'a str,
    pub(crate) username: &'a str,
    pub(crate) password: &'a str,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NativeCredentialStatus {
    pub(crate) saved: bool,
}

impl<R: Runtime> AndroidSchoolLogin<R> {
    pub(crate) fn refresh(&self, request: RefreshRequest<'_>) -> Result<NativeRefreshResult, String> {
        self.0.run_mobile_plugin("refresh", request).map_err(|error| error.to_string())
    }

    pub(crate) fn open(&self, request: OpenRequest<'_>) -> Result<(), String> {
        self.0
            .run_mobile_plugin::<()>("open", request)
            .map_err(|error| error.to_string())
    }

    pub(crate) fn status(&self) -> Result<NativeLoginStatus, String> {
        self.0
            .run_mobile_plugin("status", ())
            .map_err(|error| error.to_string())
    }

    pub(crate) fn close(&self) -> Result<(), String> {
        self.0
            .run_mobile_plugin::<()>("close", ())
            .map_err(|error| error.to_string())
    }

    pub(crate) fn save_credential(&self, request: SaveCredentialRequest<'_>) -> Result<(), String> {
        self.0
            .run_mobile_plugin::<()>("saveCredential", request)
            .map_err(|error| error.to_string())
    }

    pub(crate) fn credential_status(
        &self,
        request: CredentialKeyRequest<'_>,
    ) -> Result<NativeCredentialStatus, String> {
        self.0
            .run_mobile_plugin("credentialStatus", request)
            .map_err(|error| error.to_string())
    }

    pub(crate) fn delete_credential(
        &self,
        request: CredentialKeyRequest<'_>,
    ) -> Result<(), String> {
        self.0
            .run_mobile_plugin::<()>("deleteCredential", request)
            .map_err(|error| error.to_string())
    }
}

pub(crate) fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new(PLUGIN_NAME)
        .setup(|app, api| {
            let handle = api.register_android_plugin(ANDROID_PACKAGE, ANDROID_CLASS)?;
            app.manage(AndroidSchoolLogin(handle));
            Ok(())
        })
        .build()
}
