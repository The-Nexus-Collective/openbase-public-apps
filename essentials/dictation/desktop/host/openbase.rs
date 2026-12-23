pub mod cache;
pub mod cleanup;
pub mod cloud;
pub mod snippets;
pub mod state;
pub mod update;

use std::future::Future;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use log::{debug, warn};
use openbase_desktop::{ApiError, AppClient, Desktop};
use serde_json::json;
use tauri::{AppHandle, Manager, State};
use tauri_specta::Event;

use crate::audio_toolkit::{
    apply_custom_words, normalize_transcription_output, remove_filler_words, OutputLanguageEvidence,
};
use crate::language_detection::{LanguageDecision, LanguageSource};
use crate::managers::history::{HistoryLocation, HistoryManager};
use crate::managers::transcription::Transcription;
use crate::settings::{self, AppSettings, TranscriptionEngine};
use cache::{CacheKey, DictationPrefs, SessionCache, SessionData, SnippetEntry, WordEntry};
use cloud::{CloudError, CloudOutcome, TranscribeUpload, UploadGuard};
use state::{
    app_url, find_dictation_app, AppStatus, EngineChoice, OpenbasePerson, OpenbaseState,
    OpenbaseWorkspace,
};

pub use state::OpenbaseState as OpenbaseStateEvent;

/// How old a finished session refresh must be before recording start refreshes in the background.
pub const SESSION_STALE_AFTER: Duration = Duration::from_secs(5 * 60);
/// Retry interval when the app status is `Offline`.
pub const OFFLINE_RETRY_AFTER: Duration = Duration::from_secs(30);
/// Minimum 16 kHz audio sample count (2 seconds) before an empty non-silent dictation warns.
pub const NOTHING_UNDERSTOOD_MIN_SAMPLES: usize = 2 * 16_000;

/// Pure decision for whether recording start should kick off a background session refresh.
pub fn should_refresh_session(
    signed_in: bool,
    refresh_in_flight: bool,
    app_status: Option<AppStatus>,
    last_finished: Option<Instant>,
    now: Instant,
) -> bool {
    if !signed_in || refresh_in_flight {
        return false;
    }
    let Some(last) = last_finished else {
        return true;
    };
    let age = now.saturating_duration_since(last);
    if app_status == Some(AppStatus::Offline) {
        age > OFFLINE_RETRY_AFTER
    } else {
        age > SESSION_STALE_AFTER
    }
}

/// Pure 2-second rule for raising `NoticeCode::NothingUnderstood` on an empty dictation.
pub fn should_warn_nothing_understood(input_silent: bool, sample_count: usize) -> bool {
    !input_silent && sample_count >= NOTHING_UNDERSTOOD_MIN_SAMPLES
}

/// Frozen per-dictation OpenBase identity, workspace, app client, words, snippets and cleanup flag.
/// Captured once when a dictation (or retry) begins so audio, words, snippets and clean-up all
/// belong to one consistent account and workspace.
#[derive(Clone, Default)]
pub struct DictationSnapshot {
    pub account_hash: Option<String>,
    pub workspace: Option<String>,
    pub slug: Option<String>,
    pub app_client: Option<Arc<AppClient>>,
    pub words: Vec<WordEntry>,
    pub snippets: Vec<SnippetEntry>,
    pub cleanup: bool,
}

impl DictationSnapshot {
    pub fn signed_out() -> Self {
        Self::default()
    }

    pub fn is_cleanup_active(&self) -> bool {
        self.cleanup && self.app_client.is_some()
    }

    /// True on a fresh start when the initial workspace refresh has not yet populated `workspace`.
    pub fn needs_workspace_fallback(&self, engine: TranscriptionEngine) -> bool {
        self.workspace.is_none()
            && (self.account_hash.is_some() || engine == TranscriptionEngine::Openbase)
    }
}

/// Recording-start context frozen without taking the shared desktop account mutex.
#[derive(Clone)]
pub struct DictationContext {
    pub history_location: HistoryLocation,
    pub recorded_engine: TranscriptionEngine,
    pub snapshot: DictationSnapshot,
    pub started_at: Instant,
}

impl DictationContext {
    /// How long the person has been recording, as samples: voice detection may have kept none.
    pub fn spoken_samples(&self) -> usize {
        (self.started_at.elapsed().as_secs_f64() * 16_000.0) as usize
    }
}

#[derive(Default)]
struct RuntimeState {
    account_hash: Option<String>,
    workspace: Option<String>,
    slug: Option<String>,
    app: Option<AppStatus>,
    app_url: Option<String>,
    app_client: Option<Arc<AppClient>>,
    cloud: bool,
    refresh_in_flight: bool,
    last_refresh_finished: Option<Instant>,
}

impl RuntimeState {
    fn clear_session(&mut self) {
        self.account_hash = None;
        self.workspace = None;
        self.slug = None;
        self.app = None;
        self.app_url = None;
        self.app_client = None;
        self.cloud = false;
    }
}

pub struct OpenbaseManager {
    desktop: Arc<Desktop>,
    cache: Mutex<SessionCache>,
    runtime: Mutex<RuntimeState>,
    refresh_lock: Mutex<()>,
    active_dictation: Mutex<Option<DictationContext>>,
}

struct RefreshGuard<'a> {
    manager: &'a OpenbaseManager,
    record_finished: bool,
}

impl Drop for RefreshGuard<'_> {
    fn drop(&mut self) {
        let mut rt = self.manager.lock_runtime();
        rt.refresh_in_flight = false;
        if self.record_finished {
            rt.last_refresh_finished = Some(Instant::now());
        }
    }
}

impl OpenbaseManager {
    pub fn new(app: &AppHandle) -> Arc<Self> {
        let cache_dir = crate::portable::app_data_dir(app)
            .map(|d| d.join("openbase-cache"))
            .unwrap_or_else(|_| std::env::temp_dir().join("opendictate-openbase-cache"));
        let desktop = Desktop::load();
        let initial_account = Self::account_hash_for_desktop(&desktop);
        let rt = RuntimeState {
            account_hash: initial_account,
            ..RuntimeState::default()
        };
        Arc::new(Self {
            desktop,
            cache: Mutex::new(SessionCache::new(cache_dir)),
            runtime: Mutex::new(rt),
            refresh_lock: Mutex::new(()),
            active_dictation: Mutex::new(None),
        })
    }

    pub fn desktop(&self) -> &Arc<Desktop> {
        &self.desktop
    }

    /// Stable account identity derived solely from API origin and trimmed, lower-cased email.
    /// Never uses per-workspace `sign_in_id` (which is absent until a workspace token is traded).
    pub fn account_hash_for_desktop(desktop: &Desktop) -> Option<String> {
        if !desktop.signed_in() {
            return None;
        }
        Some(CacheKey::account_hash(
            desktop.api().origin(),
            &desktop.person().email,
        ))
    }

    /// Cached account hash from runtime state without taking the shared desktop account mutex.
    pub fn current_account_hash_cached(&self) -> Option<String> {
        self.lock_runtime().account_hash.clone()
    }

    fn lock_cache(&self) -> MutexGuard<'_, SessionCache> {
        self.cache.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn lock_runtime(&self) -> MutexGuard<'_, RuntimeState> {
        self.runtime.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn lock_refresh(&self) -> MutexGuard<'_, ()> {
        self.refresh_lock
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn lock_active_dictation(&self) -> MutexGuard<'_, Option<DictationContext>> {
        self.active_dictation
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn engine_choice(app: &AppHandle) -> Option<EngineChoice> {
        match settings::get_settings(app).transcription_engine {
            TranscriptionEngine::Unset => None,
            TranscriptionEngine::Openbase => Some(EngineChoice::Openbase),
            TranscriptionEngine::Local => Some(EngineChoice::Local),
        }
    }

    /// Drops memory and disk caches when the person signed out or switched accounts, and keeps
    /// `HistoryManager` switched to the current account's location.
    fn sync_account(&self, app: &AppHandle) -> Option<String> {
        let next_hash = Self::account_hash_for_desktop(&self.desktop);
        match next_hash {
            None => {
                self.lock_cache().clear_all();
                self.lock_runtime().clear_session();
                sync_history_account(app, None);
                None
            }
            Some(hash) => {
                {
                    let mut rt = self.lock_runtime();
                    if rt.account_hash.as_deref().is_some_and(|prev| prev != hash) {
                        self.lock_cache().clear_all();
                        rt.clear_session();
                    }
                    rt.account_hash = Some(hash.clone());
                }
                sync_history_account(app, Some(&hash));
                Some(hash)
            }
        }
    }

    fn active_cache_key(&self) -> Option<CacheKey> {
        let rt = self.lock_runtime();
        Some(CacheKey {
            account: rt.account_hash.clone()?,
            workspace: rt.workspace.clone()?,
            slug: rt.slug.clone()?,
        })
    }

    fn active_session_data(&self) -> Option<SessionData> {
        let key = self.active_cache_key()?;
        self.lock_cache().get(&key)
    }

    /// Captures a `DictationSnapshot` purely from runtime state and in-memory cache.
    /// Never takes the shared `Desktop` account mutex and never performs disk I/O.
    pub fn snapshot_from_runtime(&self) -> DictationSnapshot {
        let (account_hash, workspace, slug, app_status, app_client) = {
            let rt = self.lock_runtime();
            (
                rt.account_hash.clone(),
                rt.workspace.clone(),
                rt.slug.clone(),
                rt.app,
                rt.app_client.clone(),
            )
        };
        let Some(account) = account_hash else {
            return DictationSnapshot::signed_out();
        };

        let session = match (&workspace, &slug) {
            (Some(ws), Some(s)) => {
                let key = CacheKey {
                    account: account.clone(),
                    workspace: ws.clone(),
                    slug: s.clone(),
                };
                self.lock_cache().get_in_memory(&key)
            }
            _ => None,
        };

        let ready = app_status == Some(AppStatus::Ready) && slug.is_some();
        let (words, snippets, cleanup) = match session {
            Some(data) => (data.words, data.snippets, ready && data.prefs.cleanup),
            None => (Vec::new(), Vec::new(), false),
        };

        DictationSnapshot {
            account_hash: Some(account),
            workspace,
            slug,
            app_client: if ready { app_client } else { None },
            words,
            snippets,
            cleanup,
        }
    }

    /// Resolves a fresh-start snapshot whose `workspace` was not yet populated by falling back
    /// to `desktop.last_workspace()` once, freezing one consistent identity for the whole dictation.
    pub fn finalize_dictation_snapshot(
        &self,
        app: &AppHandle,
        snapshot: DictationSnapshot,
    ) -> DictationSnapshot {
        if snapshot.workspace.is_some() {
            return snapshot;
        }
        self.desktop.reload();
        let Some(account) = self.sync_account(app) else {
            return DictationSnapshot::signed_out();
        };
        if let Some(expected) = snapshot.account_hash.as_deref() {
            if expected != account {
                return DictationSnapshot::signed_out();
            }
        }
        let Some(workspace) = self.desktop.last_workspace().map(|w| w.tenant_id) else {
            return DictationSnapshot {
                account_hash: Some(account),
                ..DictationSnapshot::default()
            };
        };

        let (slug, session) = {
            let mut cache = self.lock_cache();
            let slug = cache.last_slug(&account, &workspace);
            let session = slug.as_ref().and_then(|s| {
                cache.get(&CacheKey {
                    account: account.clone(),
                    workspace: workspace.clone(),
                    slug: s.clone(),
                })
            });
            (slug, session)
        };

        let (words, snippets) = match session {
            Some(data) => (data.words, data.snippets),
            None => (Vec::new(), Vec::new()),
        };

        DictationSnapshot {
            account_hash: Some(account),
            workspace: Some(workspace),
            slug,
            app_client: None,
            words,
            snippets,
            cleanup: false,
        }
    }

    /// Reloads the shared desktop account, synchronizes cache/history if it changed, and
    /// reports whether the currently signed-in account still equals `expected_account`.
    pub fn verify_account_matches(&self, app: &AppHandle, expected_account: &str) -> bool {
        self.desktop.reload();
        let current = self.sync_account(app);
        current.as_deref() == Some(expected_account)
    }

    pub fn snapshot(&self, app: &AppHandle) -> OpenbaseState {
        let engine = Self::engine_choice(app);
        self.desktop.reload();
        if self.sync_account(app).is_none() {
            return OpenbaseState::signed_out(engine);
        }

        let person = self.desktop.person();
        let workspaces: Vec<OpenbaseWorkspace> = self
            .desktop
            .workspaces()
            .into_iter()
            .map(|w| OpenbaseWorkspace {
                id: w.tenant_id,
                name: w.name,
            })
            .collect();
        let workspace = self.desktop.last_workspace().map(|w| w.tenant_id);

        let (app_status, app_url_val, cloud) = {
            let rt = self.lock_runtime();
            if rt.workspace == workspace {
                (
                    rt.app.unwrap_or(AppStatus::Missing),
                    rt.app_url.clone(),
                    rt.cloud,
                )
            } else {
                (AppStatus::Missing, None, false)
            }
        };

        let cleanup = self
            .active_session_data()
            .map(|s| s.prefs.cleanup)
            .unwrap_or(false);

        OpenbaseState {
            signed_in: true,
            person: Some(OpenbasePerson {
                name: person.display().to_string(),
            }),
            workspaces,
            workspace,
            app: app_status,
            app_url: app_url_val,
            cloud,
            cleanup,
            engine,
        }
    }

    fn emit_state(&self, app: &AppHandle, state: &OpenbaseState) {
        if let Err(e) = state.emit(app) {
            warn!("Failed to emit openbase-state event: {e}");
        }
    }

    /// Blocking refresh: reloads account, discovers the Dictation app via `/api/apps`,
    /// loads `session` (words, snippets, prefs, locale) and checks `/api/transcribe`.
    /// Serialized so two refreshes never run at once.
    pub fn refresh_blocking(&self, app: &AppHandle) -> OpenbaseState {
        let _serial = self.lock_refresh();
        self.lock_runtime().refresh_in_flight = true;
        let _guard = RefreshGuard {
            manager: self,
            record_finished: true,
        };
        self.refresh_inner(app, false)
    }

    /// Starts a non-blocking background refresh on recording start when the cached session
    /// is stale (>5 min) or offline (>30 s). Decides purely from runtime state without taking
    /// the shared desktop account mutex; the worker thread performs the signed-in check.
    pub fn maybe_refresh_in_background(self: &Arc<Self>, app: &AppHandle) -> bool {
        {
            let mut rt = self.lock_runtime();
            let likely_signed_in = rt.account_hash.is_some();
            if !should_refresh_session(
                likely_signed_in,
                rt.refresh_in_flight,
                rt.app,
                rt.last_refresh_finished,
                Instant::now(),
            ) {
                return false;
            }
            rt.refresh_in_flight = true;
        }

        let manager = Arc::clone(self);
        let app_handle = app.clone();
        std::thread::spawn(move || {
            let _serial = manager.lock_refresh();
            let mut guard = RefreshGuard {
                manager: &manager,
                record_finished: false,
            };
            let signed_in = manager.desktop.signed_in();
            let should_run = {
                let mut rt = manager.lock_runtime();
                let run = should_refresh_session(
                    signed_in,
                    false,
                    rt.app,
                    rt.last_refresh_finished,
                    Instant::now(),
                );
                if run {
                    rt.refresh_in_flight = true;
                }
                run
            };
            if should_run {
                guard.record_finished = true;
                let _ = manager.refresh_inner(&app_handle, true);
            }
        });
        true
    }

    fn refresh_inner(&self, app: &AppHandle, background: bool) -> OpenbaseState {
        self.desktop.reload();
        if self.sync_account(app).is_none() {
            let state = OpenbaseState::signed_out(Self::engine_choice(app));
            self.emit_state(app, &state);
            return state;
        }

        // Best-effort workspace list refresh; ignore network errors so offline still works.
        if let Err(ApiError::Unauthorized) = self.desktop.refresh_workspaces() {
            if self.sync_account(app).is_none() {
                let state = OpenbaseState::signed_out(Self::engine_choice(app));
                self.emit_state(app, &state);
                return state;
            }
        }

        let Some(account_hash) = self.sync_account(app) else {
            let state = OpenbaseState::signed_out(Self::engine_choice(app));
            self.emit_state(app, &state);
            return state;
        };

        let Some(workspace) = self.desktop.last_workspace().map(|w| w.tenant_id) else {
            self.lock_cache().clear_all();
            {
                let mut rt = self.lock_runtime();
                rt.clear_session();
                rt.account_hash = Some(account_hash);
            }
            let state = self.snapshot(app);
            self.emit_state(app, &state);
            return state;
        };

        let cloud_available = match cloud::available(&self.desktop, &workspace) {
            Ok(avail) => avail,
            Err(ApiError::Unauthorized) => {
                self.lock_cache().drop_workspace(&account_hash, &workspace);
                false
            }
            Err(_) => false,
        };

        let origin = self.desktop.api().origin().to_string();
        let (app_status, slug_opt, url_opt, client_opt) = match self
            .desktop
            .call(&workspace, |api, token| state::list_apps(api, token))
        {
            Ok(apps) => match find_dictation_app(&apps) {
                Some(found) => {
                    let slug = found.slug.clone();
                    let url = app_url(&origin, &slug);
                    let client = Arc::new(AppClient::new(Arc::clone(&self.desktop), &workspace, &slug));
                    match client.read("session", &json!({})) {
                        Ok(value) => match serde_json::from_value::<SessionData>(value) {
                            Ok(session) => {
                                if let Some(loc) = session.locale.as_deref() {
                                    if !background || !crate::tray::dictation_in_progress(app) {
                                        apply_account_locale(app, loc);
                                    }
                                }
                                let key = CacheKey {
                                    account: account_hash.clone(),
                                    workspace: workspace.clone(),
                                    slug: slug.clone(),
                                };
                                self.lock_cache().put(key, session);
                                (AppStatus::Ready, Some(slug), Some(url), Some(client))
                            }
                            Err(_) => (AppStatus::Offline, Some(slug), Some(url), None),
                        },
                        Err(ApiError::Network(_)) => {
                            (AppStatus::Offline, Some(slug), Some(url), None)
                        }
                        Err(ApiError::Unauthorized | ApiError::Forbidden | ApiError::NotFound) => {
                            self.lock_cache().drop_workspace(&account_hash, &workspace);
                            (AppStatus::Missing, None, None, None)
                        }
                        Err(_) => (AppStatus::Offline, Some(slug), Some(url), None),
                    }
                }
                None => {
                    self.lock_cache().drop_workspace(&account_hash, &workspace);
                    (AppStatus::Missing, None, None, None)
                }
            },
            Err(ApiError::Network(_)) => {
                let cached_slug = self.lock_cache().last_slug(&account_hash, &workspace);
                let cached_url = cached_slug.as_deref().map(|s| app_url(&origin, s));
                (AppStatus::Offline, cached_slug, cached_url, None)
            }
            Err(ApiError::Unauthorized | ApiError::Forbidden) => {
                self.lock_cache().drop_workspace(&account_hash, &workspace);
                (AppStatus::Missing, None, None, None)
            }
            Err(_) => (AppStatus::Offline, None, None, None),
        };

        {
            let mut rt = self.lock_runtime();
            let preserve_ready = background
                && crate::tray::dictation_in_progress(app)
                && rt.app == Some(AppStatus::Ready)
                && app_status == AppStatus::Offline;
            if !preserve_ready {
                rt.account_hash = Some(account_hash);
                rt.workspace = Some(workspace);
                rt.slug = slug_opt;
                rt.app = Some(app_status);
                rt.app_url = url_opt;
                rt.app_client = client_opt;
                rt.cloud = cloud_available;
            }
        }

        let state = self.snapshot(app);
        self.emit_state(app, &state);
        state
    }

    pub fn active_app_client(&self) -> Option<Arc<AppClient>> {
        let rt = self.lock_runtime();
        if rt.app != Some(AppStatus::Ready) {
            return None;
        }
        if let Some(client) = rt.app_client.clone() {
            drop(rt);
            if !self.desktop.signed_in() {
                return None;
            }
            return Some(client);
        }
        let workspace = rt.workspace.clone()?;
        let slug = rt.slug.clone()?;
        drop(rt);
        if !self.desktop.signed_in() {
            return None;
        }
        Some(Arc::new(AppClient::new(
            Arc::clone(&self.desktop),
            &workspace,
            &slug,
        )))
    }

    pub fn handle_auth_revoked(&self, app: &AppHandle) {
        self.desktop.reload();
        if self.sync_account(app).is_some() {
            if let Some((account, workspace)) = {
                let rt = self.lock_runtime();
                rt.account_hash.clone().zip(rt.workspace.clone())
            } {
                self.lock_cache().drop_workspace(&account, &workspace);
            }
        }
        let state = self.snapshot(app);
        self.emit_state(app, &state);
    }
}

fn sync_history_account(app: &AppHandle, account_hash: Option<&str>) {
    if let Some(hm) = app.try_state::<Arc<HistoryManager>>() {
        if let Err(e) = hm.switch_account(account_hash) {
            warn!("Failed to switch history location for account change: {e}");
        }
    }
}

fn apply_account_locale(app: &AppHandle, locale: &str) {
    let Some(lang) = openbase_desktop::i18n::Lang::of_tag(locale) else {
        return;
    };
    openbase_desktop::i18n::set(lang);
    let mut current = settings::get_settings(app);
    if current.app_language != lang.code() {
        current.app_language = lang.code().to_string();
        settings::write_settings(app, current);
        crate::tray::update_tray_menu(app);
    }
}

#[tauri::command]
#[specta::specta]
pub async fn openbase_state(
    app: AppHandle,
    manager: State<'_, Arc<OpenbaseManager>>,
) -> Result<OpenbaseState, String> {
    let manager = Arc::clone(&manager);
    tokio::task::spawn_blocking(move || manager.snapshot(&app))
        .await
        .map_err(|_| "failed".to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn openbase_sign_in(
    app: AppHandle,
    manager: State<'_, Arc<OpenbaseManager>>,
) -> Result<OpenbaseState, String> {
    let manager = Arc::clone(&manager);
    tokio::task::spawn_blocking(move || match manager.desktop().sign_in() {
        Ok(()) => Ok(manager.refresh_blocking(&app)),
        Err(openbase_desktop::signin::SignInError::NoWorkspace) => Err("no_workspace".to_string()),
        Err(openbase_desktop::signin::SignInError::TimedOut) => Err("timed_out".to_string()),
        Err(openbase_desktop::signin::SignInError::Browser(_)) => Err("browser".to_string()),
        Err(openbase_desktop::signin::SignInError::Failed(_)) => Err("sign_in_failed".to_string()),
    })
    .await
    .map_err(|_| "failed".to_string())?
}

#[tauri::command]
#[specta::specta]
pub async fn openbase_choose_workspace(
    app: AppHandle,
    manager: State<'_, Arc<OpenbaseManager>>,
    id: String,
) -> Result<OpenbaseState, String> {
    let manager = Arc::clone(&manager);
    tokio::task::spawn_blocking(move || {
        manager.desktop().reload();
        if manager.sync_account(&app).is_none() {
            return Err("not_signed_in".to_string());
        }
        if manager.desktop().workspace(&id).is_none() {
            return Err("invalid_workspace".to_string());
        }
        manager.desktop().set_last_workspace(&id);
        Ok(manager.refresh_blocking(&app))
    })
    .await
    .map_err(|_| "failed".to_string())?
}

#[tauri::command]
#[specta::specta]
pub async fn openbase_refresh(
    app: AppHandle,
    manager: State<'_, Arc<OpenbaseManager>>,
) -> Result<OpenbaseState, String> {
    let manager = Arc::clone(&manager);
    tokio::task::spawn_blocking(move || manager.refresh_blocking(&app))
        .await
        .map_err(|_| "failed".to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn openbase_set_engine(
    app: AppHandle,
    manager: State<'_, Arc<OpenbaseManager>>,
    engine: String,
) -> Result<OpenbaseState, String> {
    let parsed = match engine.trim().to_ascii_lowercase().as_str() {
        "openbase" => TranscriptionEngine::Openbase,
        "local" => TranscriptionEngine::Local,
        _ => return Err("invalid_engine".to_string()),
    };
    let manager = Arc::clone(&manager);
    tokio::task::spawn_blocking(move || {
        let mut s = settings::get_settings(&app);
        s.transcription_engine = parsed;
        settings::write_settings(&app, s);
        let state = manager.snapshot(&app);
        manager.emit_state(&app, &state);
        debug!("Transcription engine changed to {:?}", parsed);
        Ok(state)
    })
    .await
    .map_err(|_| "failed".to_string())?
}

#[tauri::command]
#[specta::specta]
pub async fn openbase_set_cleanup(
    app: AppHandle,
    manager: State<'_, Arc<OpenbaseManager>>,
    on: bool,
) -> Result<OpenbaseState, String> {
    let manager = Arc::clone(&manager);
    tokio::task::spawn_blocking(move || {
        manager.desktop().reload();
        if manager.sync_account(&app).is_none() {
            manager.handle_auth_revoked(&app);
            return Err("not_signed_in".to_string());
        }
        let Some(client) = manager.active_app_client() else {
            return Err("app_missing".to_string());
        };
        let reply = client
            .action("savePrefs", &json!({ "cleanup": on }), None)
            .map_err(|e| match e {
                ApiError::Unauthorized => {
                    manager.handle_auth_revoked(&app);
                    "not_signed_in".to_string()
                }
                ApiError::Forbidden | ApiError::NotFound => {
                    manager.handle_auth_revoked(&app);
                    "app_missing".to_string()
                }
                ApiError::Network(_) => "offline".to_string(),
                _ => "failed".to_string(),
            })?;

        let saved_prefs = serde_json::from_value::<DictationPrefs>(reply).unwrap_or(DictationPrefs {
            cleanup: on,
            style: String::new(),
        });

        if let Some(key) = manager.active_cache_key() {
            let mut cache = manager.lock_cache();
            let mut data = cache.get(&key).unwrap_or_default();
            data.prefs.cleanup = saved_prefs.cleanup;
            if !saved_prefs.style.is_empty() {
                data.prefs.style = saved_prefs.style;
            }
            cache.put(key, data);
        }

        let state = manager.snapshot(&app);
        manager.emit_state(&app, &state);
        Ok(state)
    })
    .await
    .map_err(|_| "failed".to_string())?
}

/// Outcome of attempting OpenBase.one cloud transcription.
pub enum CloudAttempt {
    Done(Transcription),
    SwitchedToLocal,
    FallbackToLocal(CloudError),
    Error(anyhow::Error),
}

/// Builds the [`LanguageDecision`] for a cloud transcription result.
/// When no language hint was sent (`None`), the decision never claims a language.
pub(crate) fn cloud_language_decision(lang_hint: Option<String>) -> LanguageDecision {
    match lang_hint {
        Some(lang) => LanguageDecision {
            language: Some(lang),
            source: LanguageSource::Selected,
        },
        None => LanguageDecision {
            language: None,
            source: LanguageSource::Model,
        },
    }
}

/// Captures the runtime dictation snapshot without taking the desktop account mutex.
pub fn capture_runtime_snapshot(app: &AppHandle) -> DictationSnapshot {
    app.try_state::<Arc<OpenbaseManager>>()
        .map(|m| m.snapshot_from_runtime())
        .unwrap_or_else(DictationSnapshot::signed_out)
}

/// Freezes recording-start history location, chosen engine and runtime OpenBase snapshot
/// without touching the shared desktop account mutex.
pub fn begin_dictation(
    app: &AppHandle,
    history_location: HistoryLocation,
    recorded_engine: TranscriptionEngine,
) {
    if let Some(manager) = app.try_state::<Arc<OpenbaseManager>>() {
        let snapshot = manager.snapshot_from_runtime();
        *manager.lock_active_dictation() = Some(DictationContext {
            history_location,
            recorded_engine,
            snapshot,
            started_at: Instant::now(),
        });
    }
}

/// Takes the context frozen at recording start, falling back to current state if absent.
pub fn take_dictation_context(app: &AppHandle) -> DictationContext {
    if let Some(manager) = app.try_state::<Arc<OpenbaseManager>>() {
        if let Some(ctx) = manager.lock_active_dictation().take() {
            return ctx;
        }
    }
    let history_location = app.state::<Arc<HistoryManager>>().current_location();
    let recorded_engine = settings::get_settings(app).transcription_engine;
    let snapshot = capture_runtime_snapshot(app);
    DictationContext {
        history_location,
        recorded_engine,
        snapshot,
        started_at: Instant::now(),
    }
}

/// Reads the account shared by the OpenBase programs again and follows it with cache and history.
/// Blocks on the launcher or the keychain: never call it while a recording starts.
pub fn follow_shared_account(app: &AppHandle) {
    if let Some(manager) = app.try_state::<Arc<OpenbaseManager>>() {
        manager.desktop.reload();
        manager.sync_account(app);
    }
}

/// Completes the context frozen at recording start, on a worker thread. The start only knows the
/// account of the last refresh; when someone else signed in through another program since, the
/// dictation is theirs.
pub fn resolve_dictation_context(app: &AppHandle, started: DictationContext) -> DictationContext {
    follow_shared_account(app);
    let current = capture_runtime_snapshot(app);
    let mut ctx = started;
    if current.account_hash != ctx.snapshot.account_hash {
        ctx.history_location = app.state::<Arc<HistoryManager>>().current_location();
        ctx.snapshot = current;
    }
    if ctx.snapshot.needs_workspace_fallback(ctx.recorded_engine) {
        ctx.snapshot = finalize_dictation_snapshot(app, ctx.snapshot);
    }
    ctx
}

/// Resolves a fresh-start snapshot's workspace once on a worker thread if needed.
pub fn finalize_dictation_snapshot(
    app: &AppHandle,
    snapshot: DictationSnapshot,
) -> DictationSnapshot {
    match app.try_state::<Arc<OpenbaseManager>>() {
        Some(manager) => manager.finalize_dictation_snapshot(app, snapshot),
        None => snapshot,
    }
}

/// Runs OpenBase.one cloud transcription for `audio` (16 kHz mono f32 PCM) using the dictation's
/// frozen `snapshot`, rechecking engine setting and signed-in account right before the POST.
pub fn try_cloud_transcription(
    app: &AppHandle,
    audio: &[f32],
    settings: &AppSettings,
    snapshot: &DictationSnapshot,
) -> CloudAttempt {
    let Some(manager) = app.try_state::<Arc<OpenbaseManager>>() else {
        return CloudAttempt::FallbackToLocal(CloudError::NotSignedIn);
    };
    let (Some(expected_account), Some(tenant_id)) = (
        snapshot.account_hash.as_deref(),
        snapshot.workspace.as_deref(),
    ) else {
        return CloudAttempt::FallbackToLocal(CloudError::NotSignedIn);
    };

    let app_for_check = app.clone();
    let manager_for_check = Arc::clone(&manager);
    let expected_account_owned = expected_account.to_string();
    let before_post = move || {
        if !manager_for_check.verify_account_matches(&app_for_check, &expected_account_owned) {
            return UploadGuard::AccountChanged;
        }
        // Last, since the account check can wait for the launcher or the keychain.
        let current_engine = settings::get_settings(&app_for_check).transcription_engine;
        if current_engine != TranscriptionEngine::Openbase {
            return UploadGuard::SwitchedToLocal;
        }
        UploadGuard::Allow
    };

    match cloud::transcribe_samples_checked(
        manager.desktop(),
        tenant_id,
        audio,
        Some(&settings.selected_language),
        &settings.spoken_languages,
        before_post,
    ) {
        TranscribeUpload::Done(CloudOutcome::Silent, _) => CloudAttempt::Done(Transcription {
            text: String::new(),
            language: None,
        }),
        TranscribeUpload::Done(CloudOutcome::Text(raw_text), lang_hint) => {
            let text = apply_cloud_text_rules(
                &snapshot.words,
                raw_text,
                settings,
                lang_hint.as_deref(),
            );
            let language = Some(cloud_language_decision(lang_hint));
            CloudAttempt::Done(Transcription { text, language })
        }
        TranscribeUpload::SwitchedToLocal => CloudAttempt::SwitchedToLocal,
        TranscribeUpload::Error(err) => {
            if err == CloudError::Unauthorized {
                manager.handle_auth_revoked(app);
            }
            if err.should_fallback_to_local() {
                CloudAttempt::FallbackToLocal(err)
            } else {
                CloudAttempt::Error(anyhow::Error::new(err))
            }
        }
    }
}

fn apply_cloud_text_rules(
    session_words: &[WordEntry],
    raw_text: String,
    settings: &AppSettings,
    lang_hint: Option<&str>,
) -> String {
    let with_sounds = cache::apply_sounds_like(&raw_text, session_words);
    let custom_words = cache::merge_custom_words(session_words, &settings.custom_words);
    let corrected = if !custom_words.is_empty() {
        apply_custom_words(
            &with_sounds,
            &custom_words,
            settings.word_correction_threshold,
        )
    } else {
        with_sounds
    };
    let evidence = match lang_hint {
        Some(lang) if !lang.is_empty() => OutputLanguageEvidence::UserSelected(lang.to_string()),
        _ => OutputLanguageEvidence::Unknown,
    };
    let without_fillers = remove_filler_words(
        &corrected,
        &evidence,
        &settings.custom_filler_words,
        settings.filler_word_removal_enabled,
    );
    let normalized = normalize_transcription_output(&without_fillers);
    if normalized.chars().any(char::is_alphanumeric) {
        normalized
    } else {
        String::new()
    }
}

/// Merges snapshot session words with local `settings.custom_words`.
pub fn merge_words_from_snapshot(
    snapshot: &DictationSnapshot,
    local_words: &[String],
) -> Vec<String> {
    cache::merge_custom_words(&snapshot.words, local_words)
}

/// Applies snapshot `soundsLike` rules to text produced by either engine.
pub fn apply_sounds_like_from_snapshot(snapshot: &DictationSnapshot, text: &str) -> String {
    cache::apply_sounds_like(text, &snapshot.words)
}

/// Triggers a background session refresh on recording start if the session is stale or offline.
/// Never takes the shared desktop account mutex on the caller thread.
pub fn maybe_refresh_session_in_background(app: &AppHandle) {
    if let Some(manager) = app.try_state::<Arc<OpenbaseManager>>() {
        let _ = manager.maybe_refresh_in_background(app);
    }
}

/// Core output pipeline: checks raw transcript against snippets BEFORE clean-up (so cues
/// return immediately with no polish call), runs clean-up when active, and checks snippets
/// again afterwards in case clean-up normalized the dictation into a cue.
pub(crate) async fn process_output_with<F, Fut>(
    raw_text: &str,
    snippets: &[SnippetEntry],
    run_polish: F,
) -> (String, Option<String>, bool)
where
    F: FnOnce(String) -> Fut,
    Fut: Future<Output = cleanup::CleanupOutcome>,
{
    if let Some(expanded) = snippets::expand_snippet(raw_text, snippets) {
        return (expanded, None, false);
    }

    let mut final_text = raw_text.to_string();
    let mut polished_text: Option<String> = None;
    let mut failed = false;

    match run_polish(final_text.clone()).await {
        cleanup::CleanupOutcome::Done(cleaned) => {
            polished_text = Some(cleaned.clone());
            final_text = cleaned;
        }
        cleanup::CleanupOutcome::Skipped => {}
        cleanup::CleanupOutcome::TimedOut
        | cleanup::CleanupOutcome::Failed
        | cleanup::CleanupOutcome::NotSignedIn => {
            failed = true;
        }
    }

    if let Some(expanded) = snippets::expand_snippet(&final_text, snippets) {
        final_text = expanded;
    }

    (final_text, polished_text, failed)
}

/// Runs snippet matching before clean-up, OpenBase clean-up (`polish` action, max 8 seconds)
/// when active on `snapshot` (after verifying the signed-in account still matches the snapshot),
/// and snippet matching again after clean-up.
/// Returns `(final_text, polished_text, failed)`.
pub async fn process_dictation_output(
    app: &AppHandle,
    raw_text: &str,
    language: Option<&str>,
    snapshot: &DictationSnapshot,
) -> (String, Option<String>, bool) {
    let client_and_account = if snapshot.is_cleanup_active() {
        snapshot
            .app_client
            .clone()
            .zip(snapshot.account_hash.clone())
    } else {
        None
    };

    let app_for_check = app.clone();
    let manager_for_check = app.try_state::<Arc<OpenbaseManager>>().map(|m| Arc::clone(&m));

    process_output_with(raw_text, &snapshot.snippets, |text| async move {
        match (client_and_account, manager_for_check) {
            (Some((client, expected_account)), Some(manager)) => {
                cleanup::polish_via_app_checked(client, &text, language, move || {
                    manager.verify_account_matches(&app_for_check, &expected_account)
                })
                .await
            }
            _ => cleanup::CleanupOutcome::Skipped,
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::thread;

    #[test]
    fn account_hash_is_stable_before_and_after_workspace_token_trade() {
        let listener = TcpListener::bind(("127.0.0.3", 0)).unwrap();
        let origin = format!("http://127.0.0.3:{}", listener.local_addr().unwrap().port());

        let server = thread::spawn(move || {
            // 1. accept_token -> GET /api/auth/mobile-workspaces (only ws1 gets token + signInId)
            // 2. token("ws2") -> POST /api/auth/mobile-token (trades token for ws2 and attaches signInId)
            for _ in 0..2 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                let mut content_len = 0usize;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        content_len = v.trim().parse().unwrap_or(0);
                    }
                    if line == "\r\n" || line.is_empty() {
                        break;
                    }
                }
                if content_len > 0 {
                    let mut sink = vec![0u8; content_len];
                    let _ = reader.read_exact(&mut sink);
                }

                let (status, body) = if first.starts_with("GET /api/auth/mobile-workspaces") {
                    (
                        "200 OK",
                        r#"{"workspaces":[{"tenantId":"ws1","slug":"acme","name":"Acme","current":true},{"tenantId":"ws2","slug":"club","name":"Club","current":false}],"person":{"name":"Anna","email":"  Anna@Acme.TEST "},"signInId":"signin-1"}"#,
                    )
                } else if first.starts_with("POST ") {
                    ("200 OK", r#"{"token":"tok-ws2","signInId":"signin-1"}"#)
                } else {
                    ("404 Not Found", r#"{}"#)
                };
                let resp = format!(
                    "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let desktop = Desktop::for_origin(&origin);
        assert_eq!(OpenbaseManager::account_hash_for_desktop(&desktop), None);

        desktop.accept_token("tok-ws1").unwrap();
        assert_eq!(desktop.sign_in_id("ws2"), None, "ws2 has no token yet");
        let before_trade = OpenbaseManager::account_hash_for_desktop(&desktop).unwrap();
        assert_eq!(
            before_trade,
            CacheKey::account_hash(&origin, "anna@acme.test")
        );

        assert_eq!(desktop.token("ws2").unwrap(), "tok-ws2");
        assert_eq!(
            desktop.sign_in_id("ws2").as_deref(),
            Some("signin-1"),
            "ws2 now has a sign-in id"
        );
        let after_trade = OpenbaseManager::account_hash_for_desktop(&desktop).unwrap();
        assert_eq!(
            before_trade, after_trade,
            "account hash must not change once a workspace token is traded"
        );

        desktop.sign_out();
        assert_eq!(OpenbaseManager::account_hash_for_desktop(&desktop), None);
        server.join().unwrap();
    }

    #[test]
    fn snippet_matches_before_cleanup_and_skips_polish() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let snippets = vec![SnippetEntry {
            cue: "cal link".to_string(),
            text: "https://cal.example/anna".to_string(),
        }];
        let polish_called = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&polish_called);

        let (final_text, polished, failed) = rt.block_on(process_output_with(
            "Cal link!",
            &snippets,
            move |_text| async move {
                flag.store(true, Ordering::SeqCst);
                cleanup::CleanupOutcome::Done("Calendar link.".to_string())
            },
        ));

        assert_eq!(final_text, "https://cal.example/anna");
        assert_eq!(polished, None);
        assert!(!failed);
        assert!(
            !polish_called.load(Ordering::SeqCst),
            "polish must not be called when raw transcript already matches a snippet cue"
        );
    }

    #[test]
    fn snippet_still_matches_after_cleanup_normalizes_cue() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let snippets = vec![SnippetEntry {
            cue: "cal link".to_string(),
            text: "https://cal.example/anna".to_string(),
        }];
        let polish_called = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&polish_called);

        let (final_text, polished, failed) = rt.block_on(process_output_with(
            "um cal link",
            &snippets,
            move |_text| async move {
                flag.store(true, Ordering::SeqCst);
                cleanup::CleanupOutcome::Done("Cal link.".to_string())
            },
        ));

        assert!(polish_called.load(Ordering::SeqCst));
        assert_eq!(final_text, "https://cal.example/anna");
        assert_eq!(polished.as_deref(), Some("Cal link."));
        assert!(!failed);
    }

    #[test]
    fn cleanup_not_signed_in_keeps_raw_text_and_flags_notice() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let (final_text, polished, failed) = rt.block_on(process_output_with(
            "raw dictated sentence",
            &[],
            |_text| async move { cleanup::CleanupOutcome::NotSignedIn },
        ));
        assert_eq!(final_text, "raw dictated sentence");
        assert_eq!(polished, None);
        assert!(failed);
    }

    #[test]
    fn cloud_language_decision_claims_no_language_when_hint_is_none() {
        let auto = cloud_language_decision(None);
        assert_eq!(auto.language, None);
        assert_eq!(auto.source, LanguageSource::Model);

        let selected = cloud_language_decision(Some("de".to_string()));
        assert_eq!(selected.language.as_deref(), Some("de"));
        assert_eq!(selected.source, LanguageSource::Selected);
    }

    #[test]
    fn nothing_understood_warning_follows_two_second_and_silence_rules() {
        assert!(!should_warn_nothing_understood(false, 0));
        assert!(!should_warn_nothing_understood(
            false,
            NOTHING_UNDERSTOOD_MIN_SAMPLES - 1
        ));
        assert!(should_warn_nothing_understood(
            false,
            NOTHING_UNDERSTOOD_MIN_SAMPLES
        ));
        assert!(should_warn_nothing_understood(false, 48_000));
        assert!(!should_warn_nothing_understood(
            true,
            NOTHING_UNDERSTOOD_MIN_SAMPLES
        ));
        assert!(!should_warn_nothing_understood(true, 64_000));
    }

    #[test]
    fn stale_session_refresh_decision_honors_age_offline_and_concurrency() {
        let now = Instant::now();

        // Signed out or already in flight never refreshes.
        assert!(!should_refresh_session(
            false,
            false,
            Some(AppStatus::Offline),
            None,
            now
        ));
        assert!(!should_refresh_session(
            true,
            true,
            Some(AppStatus::Offline),
            None,
            now
        ));

        // No completed refresh yet while signed in and idle -> refresh.
        assert!(should_refresh_session(true, false, None, None, now));
        assert!(should_refresh_session(
            true,
            false,
            Some(AppStatus::Ready),
            None,
            now
        ));

        // Ready / Missing: > 5 minutes.
        let five_min = now.checked_sub(SESSION_STALE_AFTER).unwrap();
        let just_under_five = now.checked_sub(Duration::from_secs(299)).unwrap();
        let over_five = now.checked_sub(Duration::from_secs(301)).unwrap();
        assert!(!should_refresh_session(
            true,
            false,
            Some(AppStatus::Ready),
            Some(just_under_five),
            now
        ));
        assert!(!should_refresh_session(
            true,
            false,
            Some(AppStatus::Ready),
            Some(five_min),
            now
        ));
        assert!(should_refresh_session(
            true,
            false,
            Some(AppStatus::Ready),
            Some(over_five),
            now
        ));
        assert!(!should_refresh_session(
            true,
            false,
            Some(AppStatus::Missing),
            Some(five_min),
            now
        ));
        assert!(should_refresh_session(
            true,
            false,
            Some(AppStatus::Missing),
            Some(over_five),
            now
        ));

        // Offline: > 30 seconds.
        let thirty_s = now.checked_sub(OFFLINE_RETRY_AFTER).unwrap();
        let under_thirty = now.checked_sub(Duration::from_secs(29)).unwrap();
        let over_thirty = now.checked_sub(Duration::from_secs(31)).unwrap();
        assert!(!should_refresh_session(
            true,
            false,
            Some(AppStatus::Offline),
            Some(under_thirty),
            now
        ));
        assert!(!should_refresh_session(
            true,
            false,
            Some(AppStatus::Offline),
            Some(thirty_s),
            now
        ));
        assert!(should_refresh_session(
            true,
            false,
            Some(AppStatus::Offline),
            Some(over_thirty),
            now
        ));
    }
}
