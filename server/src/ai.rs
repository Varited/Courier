//! Optional OpenAI-compatible AI proxy (configured for Hack Club AI by default:
//! `https://ai.hackclub.com/proxy/v1`). Keeps `AI_API_KEY` strictly on the server
//! so it is never shipped inside desktop or mobile binaries.

use std::time::Duration;

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::{routes::authenticate_http, state::AppState};

pub const DEFAULT_AI_BASE_URL: &str = "https://ai.hackclub.com/proxy/v1";
pub const DEFAULT_AI_MODEL: &str = "openai/gpt-4o-mini";
const MAX_SAMPLE_CHARS: usize = 2000;

#[derive(Debug, Clone)]
pub struct AiConfig {
    pub api_key: Option<String>,
    pub base_url: String,
    pub model: String,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            api_key: None,
            base_url: DEFAULT_AI_BASE_URL.to_string(),
            model: DEFAULT_AI_MODEL.to_string(),
        }
    }
}

impl AiConfig {
    pub fn is_enabled(&self) -> bool {
        self.api_key.as_deref().is_some_and(|k| !k.trim().is_empty())
    }

    pub fn chat_completions_url(&self) -> String {
        format!("{}/chat/completions", self.base_url.trim_end_matches('/'))
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiTask {
    Summarize,
    Rename,
    Firewall,
    Troubleshoot,
}

#[derive(Debug, Deserialize)]
pub struct AiAnalyzeRequest {
    pub task: AiTask,
    #[serde(default)]
    pub file_name: String,
    #[serde(default)]
    pub file_size: Option<u64>,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub text_sample: Option<String>,
    #[serde(default)]
    pub archive_summary: Option<String>,
    #[serde(default)]
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AiAnalyzeResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggested_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub risk_score: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub risk_level: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub explanation: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tip: Option<String>,
}

fn truncate_chars(raw: &str, max: usize) -> String {
    raw.chars().take(max).collect()
}

pub fn build_prompt(req: &AiAnalyzeRequest) -> (&'static str, String) {
    let system = "You are Courier's concise file-transfer assistant. Always reply with a single raw JSON object (no markdown fences). Never invent secrets.";
    let sample = req
        .text_sample
        .as_deref()
        .map(|s| truncate_chars(s, MAX_SAMPLE_CHARS))
        .unwrap_or_default();
    let user = match req.task {
        AiTask::Summarize => format!(
            "Summarize this file in one short line. Return JSON {{\"summary\": string, \"explanation\": string}}.\nfile_name: {}\nsize_bytes: {:?}\nmime_type: {:?}\narchive: {:?}\nsample: {}",
            req.file_name, req.file_size, req.mime_type, req.archive_summary, sample
        ),
        AiTask::Rename => format!(
            "Suggest a clean, descriptive kebab-case filename preserving the extension. Return JSON {{\"suggested_name\": string, \"explanation\": string}}.\nfile_name: {}\nmime_type: {:?}\nsample: {}",
            req.file_name, req.mime_type, sample
        ),
        AiTask::Firewall => format!(
            "Assess security risk (0-100) for accepting this file. Return JSON {{\"risk_score\": number, \"risk_level\": \"safe\"|\"warn\"|\"block\", \"explanation\": string}}.\nfile_name: {}\nsize_bytes: {:?}\nmime_type: {:?}\narchive: {:?}\nsample: {}",
            req.file_name, req.file_size, req.mime_type, req.archive_summary, sample
        ),
        AiTask::Troubleshoot => format!(
            "Explain this file-transfer error clearly and give one actionable fix. Return JSON {{\"summary\": string, \"tip\": string}}.\nerror: {}",
            truncate_chars(req.error_message.as_deref().unwrap_or(""), 600)
        ),
    };
    (system, user)
}

/// Strips optional ```json ... ``` fences if a model wraps its JSON reply.
pub fn parse_ai_json(raw: &str) -> Result<AiAnalyzeResult, String> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .map(|s| s.trim_start())
        .and_then(|s| s.strip_suffix("```"))
        .unwrap_or(trimmed)
        .trim();
    serde_json::from_str::<AiAnalyzeResult>(stripped)
        .map_err(|e| format!("invalid AI JSON response: {e}"))
}

/// `GET /api/v1/ai/status` → `200 { enabled, model }`
pub async fn ai_status(State(state): State<AppState>) -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(json!({
            "enabled": state.ai.is_enabled(),
            "model": state.ai.model,
        })),
    )
}

/// `POST /api/v1/ai/analyze` (authenticated) → `200 { enabled, model, result }`
pub async fn ai_analyze(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<AiAnalyzeRequest>,
) -> impl IntoResponse {
    if let Err(resp) = authenticate_http(&state, &headers).await {
        return resp.into_response();
    }
    let Some(api_key) = state.ai.api_key.as_deref().filter(|k| !k.trim().is_empty()) else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "error": "AI assistant is not configured on this server" })),
        )
            .into_response();
    };

    let (system, user) = build_prompt(&body);
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
    {
        Ok(c) => c,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": err.to_string() })),
            )
                .into_response();
        }
    };

    let payload = json!({
        "model": state.ai.model,
        "temperature": 0.2,
        "max_tokens": 220,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user }
        ]
    });

    let response = match client
        .post(state.ai.chat_completions_url())
        .bearer_auth(api_key)
        .json(&payload)
        .send()
        .await
    {
        Ok(resp) => resp,
        Err(err) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": format!("AI upstream request failed: {}", err.without_url()) })),
            )
                .into_response();
        }
    };

    if !response.status().is_success() {
        return (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("AI provider returned HTTP {}", response.status().as_u16()) })),
        )
            .into_response();
    }

    let data: serde_json::Value = match response.json().await {
        Ok(v) => v,
        Err(err) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": format!("Could not read AI response: {err}") })),
            )
                .into_response();
        }
    };

    let content = data
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    match parse_ai_json(content) {
        Ok(result) => (
            StatusCode::OK,
            Json(json!({
                "enabled": true,
                "model": state.ai.model,
                "result": result,
            })),
        )
            .into_response(),
        Err(_) => (
            StatusCode::OK,
            Json(json!({
                "enabled": true,
                "model": state.ai.model,
                "result": AiAnalyzeResult {
                    summary: Some(truncate_chars(content.trim(), 240)),
                    ..Default::default()
                },
            })),
        )
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ai_config_uses_hack_club_defaults_and_builds_chat_url() {
        let cfg = AiConfig::default();
        assert!(!cfg.is_enabled());
        assert_eq!(
            cfg.chat_completions_url(),
            "https://ai.hackclub.com/proxy/v1/chat/completions"
        );
    }

    #[test]
    fn parse_ai_json_handles_plain_and_fenced_responses() {
        let plain = r#"{"summary":"Invoice for $420","risk_score":5,"risk_level":"safe"}"#;
        let parsed = parse_ai_json(plain).unwrap();
        assert_eq!(parsed.summary.as_deref(), Some("Invoice for $420"));
        assert_eq!(parsed.risk_score, Some(5));

        let fenced = "```json\n{\"suggested_name\":\"beach-sunset.jpg\"}\n```";
        assert_eq!(
            parse_ai_json(fenced).unwrap().suggested_name.as_deref(),
            Some("beach-sunset.jpg")
        );
    }
}
