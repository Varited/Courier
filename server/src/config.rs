use crate::ice::IceServerConfig;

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
        }
    }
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
