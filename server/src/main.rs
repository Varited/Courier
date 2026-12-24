use std::{net::SocketAddr, sync::Arc};

use courier_server::{
    auth::SessionStoreAuth,
    build_router_with_state,
    config::ServerConfig,
    email::{EmailSender, NoopEmailSender, ResendEmailSender},
    ice::EnvIceServerProvider,
    store::{
        accounts::{InMemoryAccountStore, InMemorySessionStore, PostgresAccountStore, SessionStore},
        connections::{
            InMemoryConnectionStore, PostgresConnectionStore, StoreConnectionPolicy,
        },
        signaling::{InMemorySignalingStore, RedisSignalingStore, SignalingStore},
        transfers::{InMemoryTransferRepository, PostgresTransferRepository, TransferRepository},
    },
    AppState, Services,
};

#[tokio::main]
async fn main() {
    let cfg = ServerConfig::from_env();

    let jwt_secret = cfg
        .jwt_secret
        .expect("JWT_SECRET must be set in environment (see .env.example)");

    let signaling: Arc<dyn SignalingStore> = match cfg.redis_url.as_deref() {
        Some(url) => {
            let store = RedisSignalingStore::connect(url)
                .await
                .expect("failed to connect to REDIS_URL");
            Arc::new(store)
        }
        None => {
            eprintln!("warning: REDIS_URL not set; using in-memory signaling store");
            Arc::new(InMemorySignalingStore::new())
        }
    };

    let transfers: Arc<dyn TransferRepository> = match cfg.database_url.as_deref() {
        Some(url) => {
            let repo = PostgresTransferRepository::connect(url)
                .await
                .expect("failed to connect to DATABASE_URL");
            repo.run_migrations()
                .await
                .expect("failed to run transfer schema migrations");
            Arc::new(repo)
        }
        None => {
            eprintln!("warning: DATABASE_URL not set; using in-memory transfer repository");
            Arc::new(InMemoryTransferRepository::new())
        }
    };

    // Accounts, sessions, and connections: Postgres when configured,
    // in-memory otherwise (local dev / hackathon demo).
    let (accounts, sessions, connection_store): (
        Arc<dyn courier_server::store::accounts::AccountStore>,
        Arc<dyn SessionStore>,
        Arc<dyn courier_server::store::connections::ConnectionStore>,
    ) = match cfg.database_url.as_deref() {
        Some(url) => {
            let account_store = PostgresAccountStore::connect(url)
                .await
                .expect("failed to connect account store to DATABASE_URL");
            account_store
                .run_migrations()
                .await
                .expect("failed to run account schema migrations");
            let conn_store = PostgresConnectionStore::connect(url)
                .await
                .expect("failed to connect connection store to DATABASE_URL");
            conn_store
                .run_migrations()
                .await
                .expect("failed to run connection schema migrations");
            (
                Arc::new(account_store.clone()),
                Arc::new(account_store),
                Arc::new(conn_store),
            )
        }
        None => {
            eprintln!("warning: DATABASE_URL not set; using in-memory account/session/connection stores");
            (
                Arc::new(InMemoryAccountStore::new()),
                Arc::new(InMemorySessionStore::new()),
                Arc::new(InMemoryConnectionStore::new()),
            )
        }
    };

    let email: Arc<dyn EmailSender> = match cfg.resend_api_key.as_deref() {
        Some(key) => Arc::new(ResendEmailSender::new(key)),
        None => {
            eprintln!("warning: RESEND_API_KEY not set; verification emails are logged locally");
            Arc::new(NoopEmailSender)
        }
    };

    // Real server-side permission enforcement (replaces AllowAllConnections).
    let policy = StoreConnectionPolicy::new(connection_store.clone());

    let auth = Arc::new(SessionStoreAuth::new(jwt_secret.clone(), sessions.clone()));

    let services = Services {
        accounts,
        sessions,
        connection_store,
        email,
        dev_skip_email_verify: cfg.dev_skip_email_verify,
    };

    let state = AppState::with_services(
        auth,
        Arc::new(policy),
        Arc::new(EnvIceServerProvider::new(cfg.ice)),
        signaling,
        transfers,
        services,
    );

    let app = build_router_with_state(state);
    let addr = SocketAddr::from(([0, 0, 0, 0], cfg.server_port));
    println!("courier-server listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
