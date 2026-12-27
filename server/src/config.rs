use crate::{
    ai::{AiConfig, DEFAULT_AI_BASE_URL, DEFAULT_AI_MODEL},
    blob::S3Config,
    ice::IceServerConfig,
    offline::DEFAULT_MAX_FILE_MB,
};

/// Runtime configuration loaded from environment variables defined in `.env.example`.
#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub server_port: u16,
    pub jwt_secret: Option<String>,
    pub database_url: Option<String>,
    pub redis_url: Option<String>,
    pub resend_api_key: Option<String>,
    pub dev_skip_email_verify: bool,
    pub ice: IceServerConfig,
    /// `None` unless every `S3_*` variable is set.
    pub s3: Option<S3Config>,
    pub offline_max_file_mb: u64,
    pub ai: AiConfig,
}

impl ServerConfig {
    /// Reads configuration strictly from `.env.example` environment variable names,
    /// falling back from `SERVER_PORT` to `PORT` (injected automatically by Render).
    pub fn from_env() -> Self {
        let server_port = resolve_port(
            std::env::var("SERVER_PORT").ok().as_deref(),
            std::env::var("PORT").ok().as_deref(),
        );

        Self {
            server_port,
            jwt_secret: non_empty_env("JWT_SECRET"),
            database_url: non_empty_env("DATABASE_URL"),
            redis_url: non_empty_env("REDIS_URL"),
            resend_api_key: non_empty_env("RESEND_API_KEY"),
            dev_skip_email_verify: matches!(
                non_empty_env("DEV_SKIP_EMAIL_VERIFY").as_deref(),
                Some("true") | Some("1") | Some("yes")
            ),
            ice: IceServerConfig {
                stun_url: non_empty_env("STUN_URL"),
                turn_url: non_empty_env("TURN_URL"),
                turn_username: non_empty_env("TURN_USERNAME"),
                turn_password: non_empty_env("TURN_PASSWORD"),
            },
            s3: s3_from_env(),
            offline_max_file_mb: non_empty_env("OFFLINE_MAX_FILE_MB")
                .and_then(|raw| raw.parse().ok())
                .unwrap_or(DEFAULT_MAX_FILE_MB),
            ai: AiConfig {
                api_key: non_empty_env("AI_API_KEY"),
                base_url: non_empty_env("AI_BASE_URL")
                    .unwrap_or_else(|| DEFAULT_AI_BASE_URL.to_string()),
                model: non_empty_env("AI_MODEL").unwrap_or_else(|| DEFAULT_AI_MODEL.to_string()),
            },
        }
    }
}

fn s3_from_env() -> Option<S3Config> {
    Some(S3Config {
        endpoint: non_empty_env("S3_ENDPOINT")?,
        region: non_empty_env("S3_REGION")?,
        bucket: non_empty_env("S3_BUCKET")?,
        access_key: non_empty_env("S3_ACCESS_KEY")?,
        secret_key: non_empty_env("S3_SECRET_KEY")?,
    })
}

/// Resolves the HTTP listen port: `SERVER_PORT` > `PORT` > `8080`.
pub fn resolve_port(server_port: Option<&str>, port: Option<&str>) -> u16 {
    parse_port(server_port)
        .or_else(|| parse_port(port))
        .unwrap_or(8080)
}

fn parse_port(raw: Option<&str>) -> Option<u16> {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|s| s.parse::<u16>().ok())
        .filter(|p| *p > 0)
}

fn non_empty_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}
