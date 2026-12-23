use crate::ice::IceServerConfig;

/// Runtime configuration loaded from environment variables defined in `.env.example`.
#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub server_port: u16,
    pub jwt_secret: Option<String>,
    pub database_url: Option<String>,
    pub redis_url: Option<String>,
    pub ice: IceServerConfig,
}

impl ServerConfig {
    /// Reads configuration strictly from `.env.example` environment variable names.
    pub fn from_env() -> Self {
        let server_port = std::env::var("SERVER_PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(8080);

        Self {
            server_port,
            jwt_secret: non_empty_env("JWT_SECRET"),
            database_url: non_empty_env("DATABASE_URL"),
            redis_url: non_empty_env("REDIS_URL"),
            ice: IceServerConfig {
                stun_url: non_empty_env("STUN_URL"),
                turn_url: non_empty_env("TURN_URL"),
                turn_username: non_empty_env("TURN_USERNAME"),
                turn_password: non_empty_env("TURN_PASSWORD"),
            },
        }
    }
}

fn non_empty_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}
