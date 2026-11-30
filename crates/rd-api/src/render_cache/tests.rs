use super::*;
use axum::body::to_bytes;
use tokio::{
    sync::oneshot,
    task::{JoinHandle, JoinSet},
    time::timeout,
};

const DEADLINE: Duration = Duration::from_secs(10);

fn key(n: u32) -> String {
    format!("{n:064x}")
}

async fn wait_for_bytes(svc: &Services, expected: u64) {
    timeout(DEADLINE, async {
        while svc.cached_bytes() != expected {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}

fn request(
    svc: &Services,
    key: &str,
    render: impl FnOnce() -> Result<Vec<u8>, ApiError> + Send + 'static,
) -> JoinHandle<Result<Page, ApiError>> {
    let svc = svc.clone();
    let key = key.to_owned();
    tokio::spawn(async move { svc.cache.page(&svc, &key, render).await })
}

// Observe registration, independent of scheduling speed or filesystem latency.
async fn wait_for_clients(svc: &Services, key: &str, n: usize) {
    timeout(DEADLINE, async {
        loop {
            if svc
                .cache
                .flights
                .lock()
                .unwrap()
                .get(key)
                .map_or(0, Weak::strong_count)
                == n
            {
                return;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn legacy_hit_streams_after_eviction_while_both_pools_are_full() {
    let root = tempfile::tempdir().unwrap();
    let key = key(1);
    let path = root.path().join(&key);
    let bytes = vec![0xff; 200_000];
    fs::write(&path, &bytes).unwrap();
    File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(SystemTime::UNIX_EPOCH)
        .unwrap();
    fs::write(root.path().join(".tmp-unpublished"), b"partial").unwrap();
    let svc = Services::new(root.path().to_owned(), bytes.len() as u64).unwrap();
    wait_for_bytes(&svc, bytes.len() as u64).await;
    let _render = svc.render_workers.acquire_many(2).await.unwrap();
    let _batch = svc.batch_workers.acquire().await.unwrap();
    let page = timeout(
        DEADLINE,
        svc.cache.page(&svc, &key, || panic!("legacy hit rendered")),
    )
    .await
    .unwrap()
    .unwrap();
    assert!(matches!(page, Page::File(..)));
    let touched = fs::metadata(&path).unwrap().modified().unwrap();
    assert!(touched > SystemTime::UNIX_EPOCH);
    let mut hits = JoinSet::new();
    for _ in 0..16 {
        let svc = svc.clone();
        let key = key.clone();
        hits.spawn(async move {
            svc.cache
                .page(&svc, &key, || panic!("hot hit rendered"))
                .await
                .unwrap()
        });
    }
    while let Some(hit) = timeout(DEADLINE, hits.join_next()).await.unwrap() {
        assert!(matches!(hit.unwrap(), Page::File(..)));
    }
    assert_eq!(touched, fs::metadata(&path).unwrap().modified().unwrap());
    let response = page
        .response("image/png", "\"key\"", &HeaderMap::new())
        .await
        .unwrap();
    fs::remove_file(path).unwrap();
    svc.cache.reconcile(svc.cache_bytes).unwrap();
    assert_eq!(svc.cached_bytes(), 0);
    assert_eq!(
        to_bytes(response.into_body(), bytes.len()).await.unwrap(),
        bytes
    );
    assert_eq!(svc.counters.hits.load(Relaxed), 17);
    assert_eq!(svc.counters.renders.load(Relaxed), 0);
}

#[tokio::test]
async fn cancelling_a_queued_leader_hands_off_and_last_waiter_retires_the_key() {
    let root = tempfile::tempdir().unwrap();
    let svc = Services::new(root.path().to_owned(), 1).unwrap();
    let key = key(1);
    let slots = svc.render_workers.acquire_many(2).await.unwrap();
    let _batch = timeout(DEADLINE, svc.batch_permit())
        .await
        .unwrap()
        .unwrap();
    let leader = request(&svc, &key, || panic!("cancelled leader rendered"));
    wait_for_clients(&svc, &key, 1).await;
    let follower = request(&svc, &key, || Ok(b"too large for cache".to_vec()));
    wait_for_clients(&svc, &key, 2).await;
    leader.abort();
    assert!(leader.await.is_err_and(|e| e.is_cancelled()));
    let abandoned_key = self::key(2);
    let abandoned = request(&svc, &abandoned_key, || panic!("orphan render"));
    wait_for_clients(&svc, &abandoned_key, 1).await;
    abandoned.abort();
    assert!(abandoned.await.is_err_and(|e| e.is_cancelled()));
    assert!(
        !svc.cache
            .flights
            .lock()
            .unwrap()
            .contains_key(&abandoned_key)
    );
    drop(slots);
    assert!(matches!(
        timeout(DEADLINE, follower).await.unwrap().unwrap().unwrap(),
        Page::Memory(_)
    ));
    assert!(svc.cache.flights.lock().unwrap().is_empty());
    assert_eq!(svc.cached_bytes(), 0);
    assert_eq!(svc.counters.renders.load(Relaxed), 1);
}

#[tokio::test]
async fn disconnect_during_render_shares_the_error_and_allows_a_fresh_retry() {
    let root = tempfile::tempdir().unwrap();
    let svc = Services::new(root.path().to_owned(), 0).unwrap();
    let key = key(1);
    let (started, running) = oneshot::channel();
    let (release, gate) = std::sync::mpsc::channel();
    let leader = request(&svc, &key, move || {
        started.send(()).unwrap();
        gate.recv_timeout(DEADLINE).unwrap();
        Err(ApiError::bad("failed to rasterize page"))
    });
    timeout(DEADLINE, running).await.unwrap().unwrap();
    leader.abort();
    assert!(leader.await.is_err_and(|e| e.is_cancelled()));
    assert_eq!(svc.render_workers.available_permits(), 1);
    let follower = request(&svc, &key, || panic!("overlapping render after disconnect"));
    let another = request(&svc, &key, || panic!("failure was not shared"));
    wait_for_clients(&svc, &key, 3).await;
    release.send(()).unwrap();
    for client in [follower, another] {
        let Err(err) = timeout(DEADLINE, client).await.unwrap().unwrap() else {
            panic!("expected render failure")
        };
        assert_eq!(err.status, StatusCode::BAD_REQUEST);
        assert!(err.to_string().contains("failed to rasterize page"));
    }
    assert!(svc.cache.flights.lock().unwrap().is_empty());
    assert_eq!(svc.render_workers.available_permits(), 2);
    svc.cache.page(&svc, &key, || Ok(vec![42])).await.unwrap();
    assert_eq!(svc.counters.renders.load(Relaxed), 1);
    assert_eq!(svc.cached_bytes(), 0);
}

#[tokio::test]
async fn publication_failure_serves_shared_bytes_and_next_request_can_repair_cache() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join("cache");
    fs::create_dir(&dir).unwrap();
    let svc = Services::new(dir.clone(), 100).unwrap();
    fs::remove_dir(&dir).unwrap();
    fs::write(&dir, b"unavailable").unwrap();
    let key = key(1);
    let (started, running) = oneshot::channel();
    let (release, gate) = std::sync::mpsc::channel();
    let leader = request(&svc, &key, move || {
        started.send(()).unwrap();
        gate.recv_timeout(DEADLINE).unwrap();
        Ok(vec![1, 2, 3])
    });
    timeout(DEADLINE, running).await.unwrap().unwrap();
    let follower = request(&svc, &key, || {
        panic!("duplicate render with unavailable cache")
    });
    wait_for_clients(&svc, &key, 2).await;
    release.send(()).unwrap();
    for client in [leader, follower] {
        let Page::Memory(bytes) = client.await.unwrap().unwrap() else {
            panic!("expected rendered bytes")
        };
        assert_eq!(bytes.as_ref(), &[1, 2, 3]);
    }
    assert_eq!(svc.cached_bytes(), 0);
    assert_eq!(svc.counters.renders.load(Relaxed), 1);
    fs::remove_file(&dir).unwrap();
    fs::create_dir(&dir).unwrap();
    svc.cache
        .page(&svc, &key, || Ok(vec![1, 2, 3]))
        .await
        .unwrap();
    assert_eq!(svc.cached_bytes(), 3);
    assert_eq!(fs::read(dir.join(key)).unwrap(), [1, 2, 3]);
}

#[tokio::test]
async fn concurrent_publications_count_once_and_background_eviction_reconciles_disk() {
    let root = tempfile::tempdir().unwrap();
    let old = key(0);
    let old_path = root.path().join(&old);
    fs::write(&old_path, [0; 64]).unwrap();
    File::options()
        .write(true)
        .open(&old_path)
        .unwrap()
        .set_modified(SystemTime::UNIX_EPOCH)
        .unwrap();
    let svc = Services::new(root.path().to_owned(), 96).unwrap();
    let mut writes = JoinSet::new();
    for i in 0..24 {
        let cache = svc.cache.clone();
        writes.spawn_blocking(move || cache.publish(&key(1 + i % 2), &[1; 8], 96).unwrap());
    }
    while let Some(outcome) = writes.join_next().await {
        outcome.unwrap();
    }
    wait_for_bytes(&svc, 80).await;
    svc.cache.publish(&key(3), &[2; 32], 96).unwrap();
    wait_for_bytes(&svc, 48).await;
    assert!(!old_path.exists());
    assert_eq!(
        inventory(root.path())
            .unwrap()
            .iter()
            .map(|e| e.1)
            .sum::<u64>(),
        svc.cached_bytes()
    );
}

#[tokio::test]
async fn startup_inventory_counts_writes_on_either_side_of_the_first_scan() {
    let root = tempfile::tempdir().unwrap();
    fs::write(root.path().join(key(0)), [0; 41]).unwrap();
    let svc = Services::new(root.path().to_owned(), 10_000).unwrap();
    // The current-thread runtime hasn't polled the inventory task yet.
    assert_eq!(svc.cached_bytes(), 0);
    svc.cache
        .publish(&key(1), &[1; 19], svc.cache_bytes)
        .unwrap();
    assert_eq!(svc.cached_bytes(), 19);
    let mut writes = JoinSet::new();
    for i in 2..66 {
        let svc = svc.clone();
        writes.spawn_blocking(move || {
            svc.cache
                .publish(&key(i), &[2; 7], svc.cache_bytes)
                .unwrap()
        });
    }
    while let Some(write) = writes.join_next().await {
        write.unwrap();
    }
    wait_for_bytes(&svc, 41 + 19 + 64 * 7).await;
    svc.cache
        .publish(&key(1), &[1; 19], svc.cache_bytes)
        .unwrap();
    svc.cache
        .publish(&key(66), &[3; 5], svc.cache_bytes)
        .unwrap();
    assert_eq!(svc.cached_bytes(), 41 + 19 + 64 * 7 + 5);
    assert_eq!(
        inventory(root.path())
            .unwrap()
            .iter()
            .map(|e| e.1)
            .sum::<u64>(),
        svc.cached_bytes()
    );
}
