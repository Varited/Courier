//! Postgres-backed account store tests (Neon in production, local PG in dev).
//!
//! These exercise the real SQL paths that the in-memory store tests cannot
//! cover — e.g. NOT NULL / missing-column regressions. Skipped when
//! `DATABASE_URL` is not set so `cargo test -p courier-server` stays green
//! in environments without a database.

use courier_server::store::{
    accounts::{AccountStore, PostgresAccountStore},
    new_id,
};

/// Returns the test database URL, or `None` when it is not configured.
fn database_url() -> Option<String> {
    std::env::var("DATABASE_URL")
        .ok()
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty())
}

async fn connect() -> PostgresAccountStore {
    let url = database_url().expect("DATABASE_URL is set");
    let store = PostgresAccountStore::connect(&url)
        .await
        .expect("connect to postgres");
    store
        .run_migrations()
        .await
        .expect("run idempotent migrations");
    store
}

/// Regression: `create_user` must generate and persist a `usr_…` id.
/// (The original INSERT omitted the `id` column, which only fails against a
/// real database — the in-memory store generates ids itself.)
#[tokio::test]
async fn create_user_generates_and_persists_id() {
    if database_url().is_none() {
        eprintln!("skipping create_user_generates_and_persists_id: DATABASE_URL not set");
        return;
    }
    let store = connect().await;

    let tag = new_id("pgtest");
    let email = format!("{tag}@example.com");
    let username = tag.replace('-', "_");

    let created = store
        .create_user(&email, &username, "not-a-real-hash", false, None)
        .await
        .expect("create_user against real postgres");

    assert!(
        created.id.starts_with("usr_"),
        "create_user must generate a usr_ prefixed id, got {:?}",
        created.id
    );

    // The row must be readable back from the database.
    let found = store
        .find_user_by_email(&email)
        .await
        .expect("find_user_by_email")
        .expect("created row exists");
    assert_eq!(found.id, created.id);
    assert_eq!(found.username, username);

    // Clean up so repeated runs do not litter the shared dev database.
    let pool = store.shared_pool();
    let deleted = sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(&created.id)
        .execute(&pool)
        .await
        .expect("cleanup delete");
    assert_eq!(deleted.rows_affected(), 1, "cleanup removed the row");
}

/// The unique constraints from the migration must hold on a real database.
#[tokio::test]
async fn create_user_rejects_duplicate_email() {
    if database_url().is_none() {
        eprintln!("skipping create_user_rejects_duplicate_email: DATABASE_URL not set");
        return;
    }
    let store = connect().await;

    let tag = new_id("pgdup");
    let email = format!("{tag}@example.com");

    store
        .create_user(&email, &format!("{tag}_a"), "hash-a", false, None)
        .await
        .expect("first create_user");

    let duplicate = store
        .create_user(&email, &format!("{tag}_b"), "hash-b", false, None)
        .await
        .expect_err("duplicate email must be rejected");
    assert_eq!(
        duplicate,
        courier_server::store::accounts::AccountError::DuplicateEmail
    );

    // Clean up.
    let pool = store.shared_pool();
    sqlx::query("DELETE FROM users WHERE email = $1")
        .bind(&email)
        .execute(&pool)
        .await
        .expect("cleanup delete");
}
