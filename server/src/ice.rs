use async_trait::async_trait;
use serde::{Deserialize, Serialize};

/// Single WebRTC ICE server entry matching browser `RTCIceServer`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IceServer {
    pub urls: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credential: Option<String>,
}

/// Response payload for `GET /api/v1/rtc/ice-servers`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IceServersResponse {
    pub ice_servers: Vec<IceServer>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ttl_seconds: Option<u64>,
}

/// Environment-backed ICE configuration matching `.env.example`.
#[derive(Debug, Clone, Default)]
pub struct IceServerConfig {
    pub stun_url: Option<String>,
    pub turn_url: Option<String>,
    pub turn_username: Option<String>,
    pub turn_password: Option<String>,
}

#[derive(Debug, Clone)]
pub enum IceError {
    NotConfigured,
    Upstream(String),
}

impl std::fmt::Display for IceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotConfigured => write!(f, "no STUN/TURN servers configured"),
            Self::Upstream(msg) => write!(f, "failed to fetch TURN credentials: {msg}"),
        }
    }
}

impl std::error::Error for IceError {}

#[async_trait]
pub trait IceServerProvider: Send + Sync {
    async fn get_ice_servers(&self) -> Result<IceServersResponse, IceError>;
}

/// Builds ICE configuration from `.env.example` (`STUN_URL`, `TURN_URL`, `TURN_USERNAME`, `TURN_PASSWORD`).
#[derive(Debug, Clone)]
pub struct EnvIceServerProvider {
    config: IceServerConfig,
}

impl EnvIceServerProvider {
    pub fn new(config: IceServerConfig) -> Self {
        Self { config }
    }
}

#[async_trait]
impl IceServerProvider for EnvIceServerProvider {
    async fn get_ice_servers(&self) -> Result<IceServersResponse, IceError> {
        let mut servers = Vec::new();

        if let Some(stun_url) = &self.config.stun_url {
            if !stun_url.trim().is_empty() {
                servers.push(IceServer {
                    urls: stun_url.trim().to_string(),
                    username: None,
                    credential: None,
                });
            }
        }

        if let Some(turn_url) = &self.config.turn_url {
            if !turn_url.trim().is_empty() {
                servers.push(IceServer {
                    urls: turn_url.trim().to_string(),
                    username: self.config.turn_username.clone(),
                    credential: self.config.turn_password.clone(),
                });
            }
        }

        if servers.is_empty() {
            return Err(IceError::NotConfigured);
        }

        Ok(IceServersResponse {
            ice_servers: servers,
            ttl_seconds: Some(3600),
        })
    }
}

/// Fetches dynamic TURN credentials from Metered.ca's TURN REST API and merges STUN.
#[derive(Debug, Clone)]
pub struct MeteredRestIceProvider {
    credentials_url: String,
    api_key: String,
    stun_url: Option<String>,
    http: reqwest::Client,
}

impl MeteredRestIceProvider {
    pub fn new(
        credentials_url: impl Into<String>,
        api_key: impl Into<String>,
        stun_url: Option<String>,
    ) -> Self {
        Self {
            credentials_url: credentials_url.into(),
            api_key: api_key.into(),
            stun_url,
            http: reqwest::Client::new(),
        }
    }
}

#[async_trait]
impl IceServerProvider for MeteredRestIceProvider {
    async fn get_ice_servers(&self) -> Result<IceServersResponse, IceError> {
        let mut servers = Vec::new();
        if let Some(stun_url) = &self.stun_url {
            if !stun_url.trim().is_empty() {
                servers.push(IceServer {
                    urls: stun_url.trim().to_string(),
                    username: None,
                    credential: None,
                });
            }
        }

        let resp = self
            .http
            .get(&self.credentials_url)
            .query(&[("apiKey", self.api_key.as_str())])
            .send()
            .await
            .map_err(|e| IceError::Upstream(e.to_string()))?;

        if !resp.status().is_success() {
            return Err(IceError::Upstream(format!(
                "Metered TURN API returned HTTP {}",
                resp.status()
            )));
        }

        let turn_servers: Vec<IceServer> = resp
            .json()
            .await
            .map_err(|e| IceError::Upstream(e.to_string()))?;

        servers.extend(turn_servers);
        if servers.is_empty() {
            return Err(IceError::NotConfigured);
        }

        Ok(IceServersResponse {
            ice_servers: servers,
            ttl_seconds: Some(3600),
        })
    }
}
