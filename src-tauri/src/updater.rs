use std::cmp::Ordering;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::fs::{self, File};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::io::Write;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::path::Path;
#[cfg(any(target_os = "linux", target_os = "macos", test))]
use std::path::PathBuf;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use sha2::{Digest, Sha256};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::Emitter;
use tauri::AppHandle;

pub const GITHUB_LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/Varited/Courier/releases/latest";
pub const ALLOWED_DOWNLOAD_PREFIX: &str =
    "https://github.com/Varited/Courier/releases/download/";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub tag: String,
    pub asset_name: String,
    pub download_url: String,
    pub size: u64,
    pub sha256: Option<String>,
    pub release_url: String,
    pub notes: String,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateProgress {
    pub downloaded: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubRelease {
    pub tag_name: String,
    pub html_url: String,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub assets: Vec<GitHubAsset>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubAsset {
    pub name: String,
    pub browser_download_url: String,
    pub size: u64,
    #[serde(default)]
    pub digest: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SemVer {
    major: u64,
    minor: u64,
    patch: u64,
    pre: Vec<PreId>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PreId {
    Num(u64),
    Text(String),
}

impl Ord for PreId {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Self::Num(a), Self::Num(b)) => a.cmp(b),
            (Self::Num(_), Self::Text(_)) => Ordering::Less,
            (Self::Text(_), Self::Num(_)) => Ordering::Greater,
            (Self::Text(a), Self::Text(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PreId {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        self.major
            .cmp(&other.major)
            .then_with(|| self.minor.cmp(&other.minor))
            .then_with(|| self.patch.cmp(&other.patch))
            .then_with(|| match (self.pre.is_empty(), other.pre.is_empty()) {
                (true, true) => Ordering::Equal,
                (true, false) => Ordering::Greater,
                (false, true) => Ordering::Less,
                (false, false) => self.pre.cmp(&other.pre),
            })
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn parse_semver(raw: &str) -> Option<SemVer> {
    let trimmed = raw
        .trim()
        .strip_prefix('v')
        .or_else(|| raw.trim().strip_prefix('V'))
        .unwrap_or_else(|| raw.trim());
    let without_build = trimmed.split('+').next()?;
    let (core, pre_part) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (without_build, None),
    };
    let mut nums = core.split('.');
    let major = nums.next()?.parse().ok()?;
    let minor = nums.next()?.parse().ok()?;
    let patch = nums.next()?.parse().ok()?;
    if nums.next().is_some() {
        return None;
    }
    let pre = match pre_part {
        Some(s) if !s.is_empty() => s
            .split('.')
            .map(|part| match part.parse::<u64>() {
                Ok(n) => PreId::Num(n),
                Err(_) => PreId::Text(part.to_string()),
            })
            .collect(),
        Some(_) => return None,
        None => Vec::new(),
    };
    Some(SemVer {
        major,
        minor,
        patch,
        pre,
    })
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver(current), parse_semver(candidate)) {
        (Some(cur), Some(next)) => next > cur,
        _ => false,
    }
}

pub fn normalize_sha256(digest: Option<&str>) -> Option<String> {
    let raw = digest?.trim();
    let hex = raw
        .strip_prefix("sha256:")
        .or_else(|| raw.strip_prefix("SHA256:"))
        .unwrap_or(raw)
        .trim()
        .to_ascii_lowercase();
    if hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(hex)
    } else {
        None
    }
}

pub fn is_safe_asset_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains(':')
        && !name.contains('\0')
        && !name.contains("..")
}

pub fn validate_download_url(url: &str) -> Result<(), String> {
    if !url.starts_with(ALLOWED_DOWNLOAD_PREFIX) || url.contains("..") {
        return Err("Update download URL is not from the Courier GitHub Releases host.".to_string());
    }
    Ok(())
}

pub fn select_asset<'a>(
    assets: &'a [GitHubAsset],
    os: &str,
    prefer_appimage: bool,
) -> Option<&'a GitHubAsset> {
    match os {
        "windows" => assets
            .iter()
            .find(|a| {
                let n = a.name.to_ascii_lowercase();
                n.ends_with("-setup.exe") || n.ends_with("setup.exe")
            })
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with(".msi"))
            }),
        "macos" => assets
            .iter()
            .find(|a| {
                let n = a.name.to_ascii_lowercase();
                n.contains("universal") && n.ends_with(".dmg")
            })
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with(".dmg"))
            }),
        "linux" => {
            let appimage = || {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with(".appimage"))
            };
            let deb = || {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with(".deb"))
            };
            if prefer_appimage {
                appimage().or_else(deb)
            } else {
                deb().or_else(appimage)
            }
        }
        "android" => assets
            .iter()
            .find(|a| {
                let n = a.name.to_ascii_lowercase();
                n.contains("universal") && n.ends_with(".apk")
            })
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with(".apk"))
            }),
        _ => None,
    }
}

pub fn parse_release(
    release: &GitHubRelease,
    current_version: &str,
    os: &str,
    prefer_appimage: bool,
) -> Option<UpdateInfo> {
    if !is_newer_version(current_version, &release.tag_name) {
        return None;
    }
    let asset = select_asset(&release.assets, os, prefer_appimage)?;
    if !is_safe_asset_name(&asset.name) {
        return None;
    }
    if validate_download_url(&asset.browser_download_url).is_err() {
        return None;
    }
    let version = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    Some(UpdateInfo {
        version,
        tag: release.tag_name.clone(),
        asset_name: asset.name.clone(),
        download_url: asset.browser_download_url.clone(),
        size: asset.size,
        sha256: normalize_sha256(asset.digest.as_deref()),
        release_url: release.html_url.clone(),
        notes: release.body.clone().unwrap_or_default(),
    })
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

#[cfg(any(not(any(target_os = "android", target_os = "ios")), test))]
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(any(not(any(target_os = "android", target_os = "ios")), test))]
pub fn verify_digest_hex(actual_hex: &str, expected_hex: &str) -> Result<(), String> {
    let actual = actual_hex.trim().to_ascii_lowercase();
    let expected = expected_hex.trim().to_ascii_lowercase();
    if !constant_time_eq(actual.as_bytes(), expected.as_bytes()) {
        return Err("Downloaded update failed SHA-256 verification and was discarded.".to_string());
    }
    Ok(())
}

fn http_client(current_version: &str) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(format!("Courier/{current_version}"))
        .build()
        .map_err(|e| format!("Could not initialize updater client: {e}"))
}

#[tauri::command(async)]
pub async fn check_for_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    // Use Tauri's runtime bundle version (set by `--config` in release.yml),
    // NOT `env!("CARGO_PKG_VERSION")`, which stays at Cargo.toml's 0.1.0.
    let current_version = app.package_info().version.to_string();
    let client = http_client(&current_version)?;
    let resp = client
        .get(GITHUB_LATEST_RELEASE_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not check GitHub for updates: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Update check failed with HTTP {}.",
            resp.status().as_u16()
        ));
    }

    let release: GitHubRelease = resp
        .json()
        .await
        .map_err(|e| format!("Could not read release information: {e}"))?;

    let prefer_appimage = std::env::var_os("APPIMAGE").is_some();
    Ok(parse_release(
        &release,
        &current_version,
        std::env::consts::OS,
        prefer_appimage,
    ))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command(async)]
pub async fn install_update(_app: AppHandle, _update: UpdateInfo) -> Result<(), String> {
    Err("Open the release download link to install the APK update on Android.".to_string())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command(async)]
pub async fn install_update(app: AppHandle, update: UpdateInfo) -> Result<(), String> {
    validate_download_url(&update.download_url)?;
    if !is_safe_asset_name(&update.asset_name) {
        return Err("Refusing to write an unsafe update file name.".to_string());
    }
    let expected_sha = update
        .sha256
        .as_deref()
        .and_then(|s| normalize_sha256(Some(s)))
        .ok_or_else(|| "Release asset is missing a valid SHA-256 checksum.".to_string())?;

    let temp_dir = std::env::temp_dir().join(format!("courier-update-{}", update.version));
    fs::create_dir_all(&temp_dir).map_err(|e| format!("Could not create temp folder: {e}"))?;
    let target_path = temp_dir.join(&update.asset_name);

    let download_result = download_and_verify(&app, &update, &target_path, &expected_sha).await;
    if let Err(err) = download_result {
        let _ = fs::remove_file(&target_path);
        return Err(err);
    }

    apply_installer(&app, &target_path, &update.asset_name)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
async fn download_and_verify(
    app: &AppHandle,
    update: &UpdateInfo,
    target_path: &Path,
    expected_sha: &str,
) -> Result<(), String> {
    let current_version = app.package_info().version.to_string();
    let client = http_client(&current_version)?;
    let resp = client
        .get(&update.download_url)
        .send()
        .await
        .map_err(|e| format!("Could not download update: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Update download failed with HTTP {}.",
            resp.status().as_u16()
        ));
    }

    let total = resp.content_length().unwrap_or(update.size);
    let mut file = File::create(target_path)
        .map_err(|e| format!("Could not create temporary installer file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_emit: u64 = 0;

    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Download interrupted: {e}"))?;
        file.write_all(&bytes)
            .map_err(|e| format!("Failed writing update file: {e}"))?;
        hasher.update(&bytes);
        downloaded = downloaded.saturating_add(bytes.len() as u64);
        if downloaded.saturating_sub(last_emit) >= 256 * 1024 || downloaded == total {
            last_emit = downloaded;
            let _ = app.emit("update:progress", UpdateProgress { downloaded, total });
        }
    }
    file.flush()
        .map_err(|e| format!("Failed flushing update file: {e}"))?;
    let _ = app.emit("update:progress", UpdateProgress { downloaded, total });

    let actual_hex = hex_encode(&hasher.finalize());
    verify_digest_hex(&actual_hex, expected_sha)
}

#[cfg(target_os = "windows")]
fn apply_installer(app: &AppHandle, installer_path: &Path, asset_name: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let current_exe =
        std::env::current_exe().map_err(|e| format!("Could not locate running executable: {e}"))?;
    let parent = installer_path
        .parent()
        .ok_or_else(|| "Missing temporary installer folder.".to_string())?;
    let script_path = parent.join("apply-update.cmd");

    let installer_str = installer_path.to_string_lossy();
    let exe_str = current_exe.to_string_lossy();
    let install_cmd = if asset_name.to_ascii_lowercase().ends_with(".msi") {
        format!("msiexec /i \"{installer_str}\" /passive /norestart")
    } else {
        // NSIS silent install replaces the existing directory in place.
        format!("\"{installer_str}\" /S")
    };

    // `ping` waits reliably even under CREATE_NO_WINDOW where `timeout` exits immediately.
    let script = format!(
        "@echo off\r\n\
         ping -n 3 127.0.0.1 >nul\r\n\
         {install_cmd}\r\n\
         if exist \"{exe_str}\" start \"\" \"{exe_str}\"\r\n\
         del /f /q \"{installer_str}\" >nul 2>&1\r\n\
         del /f /q \"%~f0\" >nul 2>&1\r\n"
    );
    fs::write(&script_path, script)
        .map_err(|e| format!("Could not prepare update launcher: {e}"))?;

    std::process::Command::new("cmd")
        .args(["/C", &script_path.to_string_lossy()])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Could not launch update installer: {e}"))?;

    app.exit(0);
    Ok(())
}

#[cfg(target_os = "linux")]
fn apply_installer(app: &AppHandle, installer_path: &Path, asset_name: &str) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;

    if asset_name.to_ascii_lowercase().ends_with(".appimage") {
        if let Some(appimage_env) = std::env::var_os("APPIMAGE") {
            let dest = PathBuf::from(appimage_env);
            let staged = dest.with_extension("courier-update.tmp");
            fs::copy(installer_path, &staged)
                .map_err(|e| format!("Could not stage updated AppImage: {e}"))?;
            let mut perms = fs::metadata(&staged)
                .map_err(|e| format!("Could not read AppImage permissions: {e}"))?
                .permissions();
            perms.set_mode(0o755);
            fs::set_permissions(&staged, perms)
                .map_err(|e| format!("Could not mark updated AppImage executable: {e}"))?;
            fs::rename(&staged, &dest)
                .map_err(|e| format!("Could not replace running AppImage: {e}"))?;
            let _ = fs::remove_file(installer_path);
            std::process::Command::new(&dest)
                .spawn()
                .map_err(|e| format!("Could not restart updated AppImage: {e}"))?;
            app.exit(0);
            return Ok(());
        }
    }

    // Fallback for .deb or non-AppImage installs: open the verified installer in the OS handler.
    std::process::Command::new("xdg-open")
        .arg(installer_path)
        .spawn()
        .map_err(|e| format!("Could not open downloaded installer: {e}"))?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn apply_installer(app: &AppHandle, installer_path: &Path, _asset_name: &str) -> Result<(), String> {
    let current_exe =
        std::env::current_exe().map_err(|e| format!("Could not locate running app: {e}"))?;
    let app_bundle = enclosing_app_bundle(&current_exe);

    if let Some(bundle_path) = app_bundle {
        let mount_point = installer_path
            .parent()
            .unwrap_or_else(|| Path::new("/tmp"))
            .join("mnt");
        fs::create_dir_all(&mount_point)
            .map_err(|e| format!("Could not create DMG mount folder: {e}"))?;

        let attached = std::process::Command::new("hdiutil")
            .args(["attach", "-nobrowse", "-readonly", "-mountpoint"])
            .arg(&mount_point)
            .arg(installer_path)
            .status()
            .map_err(|e| format!("Could not mount update DMG: {e}"))?;

        if attached.success() {
            let source_app = mount_point.join("Courier.app");
            let staged_app = bundle_path.with_extension("app.new");
            let backup_app = bundle_path.with_extension("app.old");
            let _ = fs::remove_dir_all(&staged_app);
            let _ = fs::remove_dir_all(&backup_app);

            let copied = std::process::Command::new("ditto")
                .arg(&source_app)
                .arg(&staged_app)
                .status();

            let _ = std::process::Command::new("hdiutil")
                .args(["detach", "-quiet"])
                .arg(&mount_point)
                .status();

            if let Ok(status) = copied {
                if status.success()
                    && fs::rename(&bundle_path, &backup_app).is_ok()
                    && fs::rename(&staged_app, &bundle_path).is_ok()
                {
                    let _ = fs::remove_dir_all(&backup_app);
                    let _ = fs::remove_file(installer_path);
                    let _ = std::process::Command::new("open")
                        .arg("-n")
                        .arg(&bundle_path)
                        .spawn();
                    app.exit(0);
                    return Ok(());
                }
            }
            // Roll back staging if swapping failed (e.g. non-writable /Applications).
            if backup_app.exists() && !bundle_path.exists() {
                let _ = fs::rename(&backup_app, &bundle_path);
            }
            let _ = fs::remove_dir_all(&staged_app);
        }
    }

    // Fallback: open the verified DMG so the user can drag Courier.app into Applications.
    std::process::Command::new("open")
        .arg(installer_path)
        .spawn()
        .map_err(|e| format!("Could not open downloaded DMG: {e}"))?;
    Ok(())
}

#[cfg(any(target_os = "macos", test))]
fn enclosing_app_bundle(exe: &Path) -> Option<PathBuf> {
    exe.ancestors()
        .find(|p| p.extension().and_then(|e| e.to_str()) == Some("app"))
        .map(Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_assets() -> Vec<GitHubAsset> {
        vec![
            GitHubAsset {
                name: "Courier_0.2.1_x64-setup.exe".into(),
                browser_download_url:
                    "https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_x64-setup.exe"
                        .into(),
                size: 2911699,
                digest: Some(
                    "sha256:bdecdaac4ca47a9747d8aa5eacbe956d374345b217a7f56e6b2d1f2a6b1bd34b"
                        .into(),
                ),
            },
            GitHubAsset {
                name: "Courier_0.2.1_x64_en-US.msi".into(),
                browser_download_url:
                    "https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_x64_en-US.msi"
                        .into(),
                size: 4157440,
                digest: Some(
                    "sha256:aa523ace6d5c457815ea70dbbbd4304012f4c27080b0e7266e401e2f46afcd26"
                        .into(),
                ),
            },
            GitHubAsset {
                name: "Courier_0.2.1_universal.dmg".into(),
                browser_download_url:
                    "https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_universal.dmg"
                        .into(),
                size: 9322428,
                digest: Some(
                    "sha256:ef0fd388564e70d89e69ff22c4eb1b32b3bdb41ea1a1cadf55c01ed8007b6bf5"
                        .into(),
                ),
            },
            GitHubAsset {
                name: "Courier_0.2.1_amd64.AppImage".into(),
                browser_download_url:
                    "https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_amd64.AppImage"
                        .into(),
                size: 89340408,
                digest: Some(
                    "sha256:8ea306411487b0b095f164beb69cd9433b0fc895dc0b2f4024316164e4f000c7"
                        .into(),
                ),
            },
            GitHubAsset {
                name: "Courier_0.2.1_amd64.deb".into(),
                browser_download_url:
                    "https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_amd64.deb"
                        .into(),
                size: 6034246,
                digest: Some(
                    "sha256:413a408cf5c2fdbf9bb6277f85f912d1a5ad0aa54f41eb51c2cc69eddf45c2ed"
                        .into(),
                ),
            },
        ]
    }

    #[test]
    fn semver_comparison_handles_v_prefix_and_prereleases() {
        assert!(is_newer_version("0.1.0", "v0.2.1"));
        assert!(is_newer_version("0.2.9", "0.10.0"));
        assert!(is_newer_version("1.0.0-alpha.1", "1.0.0"));
        assert!(is_newer_version("1.0.0-alpha.2", "1.0.0-alpha.10"));
        assert!(!is_newer_version("0.2.1", "v0.2.1"));
        assert!(!is_newer_version("0.3.0", "v0.2.1"));
        assert!(!is_newer_version("bad", "v0.2.1"));
    }

    #[test]
    fn selects_expected_platform_installer() {
        let assets = sample_assets();
        assert_eq!(
            select_asset(&assets, "windows", false).unwrap().name,
            "Courier_0.2.1_x64-setup.exe"
        );
        assert_eq!(
            select_asset(&assets, "macos", false).unwrap().name,
            "Courier_0.2.1_universal.dmg"
        );
        assert_eq!(
            select_asset(&assets, "linux", true).unwrap().name,
            "Courier_0.2.1_amd64.AppImage"
        );
        assert_eq!(
            select_asset(&assets, "linux", false).unwrap().name,
            "Courier_0.2.1_amd64.deb"
        );
        let mut android_assets = assets.clone();
        android_assets.push(GitHubAsset {
            name: "Courier_0.2.1_universal.apk".into(),
            browser_download_url:
                "https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_universal.apk"
                    .into(),
            size: 12_000_000,
            digest: None,
        });
        assert_eq!(
            select_asset(&android_assets, "android", false).unwrap().name,
            "Courier_0.2.1_universal.apk"
        );
    }

    #[test]
    fn rejects_unsafe_urls_names_and_bad_digests() {
        assert!(validate_download_url(
            "https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_x64-setup.exe"
        )
        .is_ok());
        assert!(validate_download_url("https://evil.example/Courier.exe").is_err());
        assert!(validate_download_url(
            "https://github.com/Varited/Courier/releases/download/../evil.exe"
        )
        .is_err());

        assert!(is_safe_asset_name("Courier_0.2.1_x64-setup.exe"));
        assert!(!is_safe_asset_name("../Courier.exe"));
        assert!(!is_safe_asset_name("sub/Courier.exe"));
        assert!(!is_safe_asset_name("C:Courier.exe"));

        let good = "bdecdaac4ca47a9747d8aa5eacbe956d374345b217a7f56e6b2d1f2a6b1bd34b";
        assert_eq!(
            normalize_sha256(Some(&format!("sha256:{good}"))),
            Some(good.to_string())
        );
        assert_eq!(normalize_sha256(Some("sha256:short")), None);
        assert!(verify_digest_hex(good, good).is_ok());
        assert!(verify_digest_hex(&"0".repeat(64), good).is_err());
    }

    #[test]
    fn finds_enclosing_macos_app_bundle() {
        let exe = Path::new("/Applications/Courier.app/Contents/MacOS/courier");
        assert_eq!(
            enclosing_app_bundle(exe),
            Some(PathBuf::from("/Applications/Courier.app"))
        );
    }
}
