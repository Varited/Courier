use std::{net::SocketAddr, sync::Arc};

use courier_server::{
    auth::{AllowAllConnections, JwtSessionAuth},
    build_router_with_state,
    config::ServerConfig,
    ice::EnvIceServerProvider,
    store::{
        signaling::{InMemorySignalingStore, RedisSignalingStore, SignalingStore},
        transfers::{InMemoryTransferRepository, PostgresTransferRepository, TransferRepository},
    },
    AppState,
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

    eprintln!("warning: using AllowAllConnections policy until Step 2 connection/block DB routes are wired");

    let state = AppState::new(
        Arc::new(JwtSessionAuth::new(jwt_secret)),
        Arc::new(AllowAllConnections),
        Arc::new(EnvIceServerProvider::new(cfg.ice)),
        signaling,
        transfers,
    );

    let app = build_router_with_state(state);
    let addr = SocketAddr::from(([0, 0, 0, 0], cfg.server_port));
    println!("courier-server listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
