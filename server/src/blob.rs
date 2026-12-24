//! Where sealed files wait: any S3-compatible bucket (Backblaze B2, Cloudflare
//! R2, MinIO), reached with presigned URLs so file bytes never pass through
//! this server.

use std::time::{SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};

/// An upload only has to start within this time, not finish.
const UPLOAD_URL_SECS: u64 = 60 * 60;
const DOWNLOAD_URL_SECS: u64 = 15 * 60;
/// For the server's own calls, made at once.
const OWN_URL_SECS: u64 = 60;

#[async_trait]
pub trait BlobStore: Send + Sync {
    /// Accepts one `PUT` of exactly `size` bytes.
    fn upload_url(&self, key: &str, size: u64) -> String;
    fn download_url(&self, key: &str) -> String;
    /// `None` when nothing is stored under this key.
    async fn size(&self, key: &str) -> Result<Option<u64>, String>;
    /// Succeeds too when it was already gone.
    async fn delete(&self, key: &str) -> Result<(), String>;
}

#[derive(Debug, Clone)]
pub struct S3Config {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
}

#[derive(Clone)]
pub struct S3BlobStore {
    config: S3Config,
    http: reqwest::Client,
}

impl S3BlobStore {
    pub fn new(config: S3Config) -> Result<Self, String> {
        let endpoint = config.endpoint.trim().trim_end_matches('/').to_string();
        if !endpoint.starts_with("http://") && !endpoint.starts_with("https://") {
            return Err("S3_ENDPOINT must start with http:// or https://".into());
        }
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self {
            config: S3Config { endpoint, ..config },
            http,
        })
    }

    fn url(&self, method: &str, key: &str, content_length: Option<u64>, expires: u64) -> String {
        presign(
            &self.config,
            method,
            &format!("/{}/{key}", self.config.bucket),
            content_length,
            expires,
            unix_now_secs(),
        )
    }
}

#[async_trait]
impl BlobStore for S3BlobStore {
    fn upload_url(&self, key: &str, size: u64) -> String {
        self.url("PUT", key, Some(size), UPLOAD_URL_SECS)
    }

    fn download_url(&self, key: &str) -> String {
        self.url("GET", key, None, DOWNLOAD_URL_SECS)
    }

    async fn size(&self, key: &str) -> Result<Option<u64>, String> {
        let response = self
            .http
            .head(self.url("HEAD", key, None, OWN_URL_SECS))
            .send()
            .await
            .map_err(|e| e.without_url().to_string())?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !response.status().is_success() {
            return Err(format!("storage answered {}", response.status()));
        }
        response
            .headers()
            .get(reqwest::header::CONTENT_LENGTH)
            .and_then(|value| value.to_str().ok()?.parse().ok())
            .map(Some)
            .ok_or_else(|| "storage did not say how big the file is".into())
    }

    async fn delete(&self, key: &str) -> Result<(), String> {
        let response = self
            .http
            .delete(self.url("DELETE", key, None, OWN_URL_SECS))
            .send()
            .await
            .map_err(|e| e.without_url().to_string())?;
        if response.status().is_success() || response.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(());
        }
        Err(format!("storage answered {}", response.status()))
    }
}

/// AWS Signature Version 4 in the query string, for `UNSIGNED-PAYLOAD`.
/// `path` must hold nothing that needs escaping besides its slashes.
fn presign(
    config: &S3Config,
    method: &str,
    path: &str,
    content_length: Option<u64>,
    expires_secs: u64,
    now_secs: u64,
) -> String {
    let host = config
        .endpoint
        .split_once("://")
        .map_or(config.endpoint.as_str(), |(_, host)| host);
    let (date, time) = amz_date(now_secs);
    let scope = format!("{date}/{}/s3/aws4_request", config.region);
    let (headers, signed) = match content_length {
        Some(length) => (
            format!("content-length:{length}\nhost:{host}\n"),
            "content-length;host",
        ),
        None => (format!("host:{host}\n"), "host"),
    };
    let query = format!(
        "X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential={}&X-Amz-Date={date}T{time}Z\
         &X-Amz-Expires={expires_secs}&X-Amz-SignedHeaders={}",
        escape(&format!("{}/{scope}", config.access_key)),
        escape(signed),
    );
    let request = format!("{method}\n{path}\n{query}\n{headers}\n{signed}\nUNSIGNED-PAYLOAD");
    let to_sign = format!(
        "AWS4-HMAC-SHA256\n{date}T{time}Z\n{scope}\n{}",
        hex(&Sha256::digest(request.as_bytes()))
    );
    let mut key = hmac(format!("AWS4{}", config.secret_key).as_bytes(), &date);
    for part in [config.region.as_str(), "s3", "aws4_request"] {
        key = hmac(&key, part);
    }
    let signature = hex(&hmac(&key, &to_sign));
    format!(
        "{}{path}?{query}&X-Amz-Signature={signature}",
        config.endpoint
    )
}

fn hmac(key: &[u8], message: &str) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes a key of any length");
    mac.update(message.as_bytes());
    mac.finalize().into_bytes().to_vec()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn escape(raw: &str) -> String {
    raw.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// `("20130524", "000000")` in UTC.
fn amz_date(secs: u64) -> (String, String) {
    // Howard Hinnant's days-to-civil, counting years from March.
    let days = (secs / 86_400) as i64 + 719_468;
    let era = days / 146_097;
    let day_of_era = days % 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 { shifted_month + 3 } else { shifted_month - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    let left = secs % 86_400;
    (
        format!("{year:04}{month:02}{day:02}"),
        format!("{:02}{:02}{:02}", left / 3600, left % 3600 / 60, left % 60),
    )
}

fn unix_now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The worked example in Amazon's documentation of presigned URLs.
    #[test]
    fn signs_like_amazons_own_example() {
        let config = S3Config {
            endpoint: "https://examplebucket.s3.amazonaws.com".into(),
            region: "us-east-1".into(),
            bucket: "unused".into(),
            access_key: "AKIAIOSFODNN7EXAMPLE".into(),
            secret_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".into(),
        };
        let url = presign(&config, "GET", "/test.txt", None, 86_400, 1_369_353_600);
        assert!(url.ends_with(
            "&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
        ));
    }

    #[test]
    fn dates_cross_leap_days_and_years() {
        let date = |secs| {
            let (day, time) = amz_date(secs);
            format!("{day}T{time}")
        };
        assert_eq!(date(0), "19700101T000000");
        assert_eq!(date(951_782_399), "20000228T235959");
        assert_eq!(date(951_782_400), "20000229T000000");
        assert_eq!(date(1_735_689_599), "20241231T235959");
        assert_eq!(date(1_735_689_600), "20250101T000000");
    }

    #[test]
    fn refuses_an_endpoint_without_a_scheme() {
        let config = S3Config {
            endpoint: "s3.example.com".into(),
            region: "auto".into(),
            bucket: "b".into(),
            access_key: "a".into(),
            secret_key: "s".into(),
        };
        assert!(S3BlobStore::new(config).is_err());
    }
}
