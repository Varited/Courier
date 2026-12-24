use async_trait::async_trait;

/// Delivers verification emails. Production uses Resend; local dev and tests
/// use [`NoopEmailSender`] / [`RecordingEmailSender`].
#[async_trait]
pub trait EmailSender: Send + Sync {
    async fn send_verification(&self, to: &str, token: &str) -> Result<(), String>;

    /// `true` when no real delivery happens, so the API may expose the token
    /// as `dev_token` in the register response instead of emailing it.
    fn is_noop(&self) -> bool {
        false
    }
}

/// Discards emails and logs to stderr. Used when `RESEND_API_KEY` is unset.
#[derive(Debug, Default)]
pub struct NoopEmailSender;

#[async_trait]
impl EmailSender for NoopEmailSender {
    async fn send_verification(&self, to: &str, token: &str) -> Result<(), String> {
        eprintln!("[email] DEV verification for {to}: token={token}");
        Ok(())
    }

    fn is_noop(&self) -> bool {
        true
    }
}

/// Sends verification emails through the Resend HTTP API.
#[derive(Debug, Clone)]
pub struct ResendEmailSender {
    api_key: String,
    client: reqwest::Client,
    from: String,
}

impl ResendEmailSender {
    pub fn new(api_key: impl Into<String>) -> Self {
        Self {
            api_key: api_key.into(),
            client: reqwest::Client::new(),
            from: std::env::var("RESEND_FROM")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "Courier <onboarding@resend.dev>".to_string()),
        }
    }
}

#[async_trait]
impl EmailSender for ResendEmailSender {
    async fn send_verification(&self, to: &str, token: &str) -> Result<(), String> {
        let body = serde_json::json!({
            "from": self.from,
            "to": [to],
            "subject": "Verify your Courier account",
            "text": format!(
                "Welcome to Courier!\n\nYour verification code is: {token}\n\n\
                 It expires when used. If you did not create this account, ignore this email."
            ),
        });

        let response = self
            .client
            .post("https://api.resend.com/emails")
            .bearer_auth(&self.api_key)
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("resend request failed: {e}"))?;

        if !response.status().is_success() {
            let status = response.status();
            let text = response.text().await.unwrap_or_default();
            return Err(format!("resend returned {status}: {text}"));
        }
        Ok(())
    }
}

/// Test double that records every verification email so tests can read tokens.
#[derive(Debug, Default)]
pub struct RecordingEmailSender {
    sent: tokio::sync::Mutex<Vec<RecordedEmail>>,
}

#[derive(Debug, Clone)]
pub struct RecordedEmail {
    pub to: String,
    pub token: String,
}

impl RecordingEmailSender {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn last_token_for(&self, email: &str) -> Option<String> {
        let sent = self.sent.lock().await;
        sent.iter().rev().find(|e| e.to == email).map(|e| e.token.clone())
    }

    pub async fn len(&self) -> usize {
        self.sent.lock().await.len()
    }

    pub async fn is_empty(&self) -> bool {
        self.sent.lock().await.is_empty()
    }
}

#[async_trait]
impl EmailSender for RecordingEmailSender {
    async fn send_verification(&self, to: &str, token: &str) -> Result<(), String> {
        self.sent.lock().await.push(RecordedEmail {
            to: to.to_string(),
            token: token.to_string(),
        });
        Ok(())
    }
}
