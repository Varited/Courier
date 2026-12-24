//! The same promises against real services. Skipped unless `DATABASE_URL`, or
//! all of `S3_*`, are set, like `postgres_accounts_test.rs`.

use courier_server::{
    blob::{BlobStore, S3BlobStore},
    config::ServerConfig,
    store::{
        new_id,
        offline::{
            DeviceKey, OfflineFile, OfflineStore, PostgresOfflineStore, SealedKey, MAX_DEVICE_KEYS,
        },
        transfers::{NewTransferRecord, PostgresTransferRepository, TransferRepository},
    },
};
use courier_transfer::TransferRoute;

#[tokio::test]
async fn postgres_keeps_files_and_keys() {
    let Some(url) = ServerConfig::from_env().database_url else {
        eprintln!("skipping postgres_keeps_files_and_keys: DATABASE_URL not set");
        return;
    };
    let transfers = PostgresTransferRepository::connect(&url).await.unwrap();
    transfers.run_migrations().await.unwrap();
    let store = PostgresOfflineStore::connect(&url).await.unwrap();
    store.run_migrations().await.unwrap();
    store.run_migrations().await.expect("migrations can run again");

    let bob = new_id("usr");
    for n in 0..=MAX_DEVICE_KEYS {
        let key = DeviceKey { key_id: format!("k{n}"), public_key: "pub".into() };
        store.put_device_key(&bob, &format!("dev{n}"), key).await.unwrap();
    }
    let keys = store.device_keys(&bob).await.unwrap();
    assert_eq!(keys.len(), MAX_DEVICE_KEYS);
    assert_eq!(keys[0].key_id, format!("k{MAX_DEVICE_KEYS}"), "newest first");
    assert!(keys.iter().all(|key| key.key_id != "k0"), "the oldest gave way");
    store.remove_device_keys(&bob, "dev1").await.unwrap();
    assert_eq!(store.device_keys(&bob).await.unwrap().len(), MAX_DEVICE_KEYS - 1);

    let id = new_id("t");
    transfers
        .create_transfer(NewTransferRecord {
            transfer_id: id.clone(),
            sender_id: "alice".into(),
            recipient_id: bob.clone(),
            file_name: "a.bin".into(),
            file_size: 1,
            mime_type: None,
            route: TransferRoute::Offline,
            checksum_sha256: None,
        })
        .await
        .unwrap();
    let mut file = OfflineFile {
        transfer_id: id.clone(),
        recipient_id: bob.clone(),
        object_key: "offline/x".into(),
        sealed_size: 17,
        sealed_keys: vec![SealedKey {
            key_id: "k2".into(),
            ephemeral_key: "e".into(),
            wrapped_key: "w".into(),
        }],
        ready: false,
        sweep_at_ms: 1_000_123,
        expires_at_ms: 2_000_456,
    };
    store.add_file(file.clone()).await.unwrap();
    assert_eq!(store.get_file(&id).await.unwrap().as_ref(), Some(&file));
    assert!(store.ready_for(&bob).await.unwrap().is_empty());
    let due = |now| {
        let (store, id) = (store.clone(), id.clone());
        async move {
            let files = store.due_for_sweep(now).await.unwrap();
            files.iter().any(|file| file.transfer_id == id)
        }
    };
    assert!(!due(1_000_122).await);
    assert!(due(1_000_123).await);

    store.mark_ready(&id).await.unwrap();
    file.ready = true;
    file.sweep_at_ms = file.expires_at_ms;
    assert_eq!(store.ready_for(&bob).await.unwrap(), vec![file]);
    store.sweep_again_at(&id, 5).await.unwrap();
    assert!(due(5).await);
    store.remove_file(&id).await.unwrap();
    assert!(store.get_file(&id).await.unwrap().is_none());
}

#[tokio::test]
async fn storage_takes_exactly_what_was_signed_for() {
    let Some(s3) = ServerConfig::from_env().s3 else {
        eprintln!("skipping storage_takes_exactly_what_was_signed_for: S3_* not set");
        return;
    };
    let blobs = S3BlobStore::new(s3).unwrap();
    let http = reqwest::Client::new();
    let key = format!("offline/{}", new_id("test"));
    assert_eq!(blobs.size(&key).await.unwrap(), None);

    let url = blobs.upload_url(&key, 5);
    let longer = http.put(&url).body("123456").send().await.unwrap();
    assert!(longer.status().is_client_error(), "a bigger file must be refused");
    let exact = http.put(&url).body("12345").send().await.unwrap();
    assert!(exact.status().is_success(), "{}", exact.status());
    assert_eq!(blobs.size(&key).await.unwrap(), Some(5));

    let got = http.get(blobs.download_url(&key)).send().await.unwrap();
    assert_eq!(got.text().await.unwrap(), "12345");
    let bare = blobs.download_url(&key);
    let bare = http.get(bare.split('?').next().unwrap()).send().await.unwrap();
    assert!(!bare.status().is_success(), "not without a signature");

    blobs.delete(&key).await.unwrap();
    blobs.delete(&key).await.expect("deleting twice is fine");
    assert_eq!(blobs.size(&key).await.unwrap(), None);
}
