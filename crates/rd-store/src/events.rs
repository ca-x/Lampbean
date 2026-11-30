//! Transient, owner-scoped invalidations. Clients re-read committed data after reconnecting.
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::broadcast;

type Topics = Arc<Mutex<HashMap<String, broadcast::Sender<Value>>>>;

#[derive(Clone, Default)]
pub(crate) struct Events(Topics);

pub struct Subscription {
    topics: Topics,
    owner: String,
    receiver: Option<broadcast::Receiver<Value>>,
}

impl Subscription {
    pub async fn recv(&mut self) -> Result<Value, broadcast::error::RecvError> {
        self.receiver
            .as_mut()
            .expect("live subscription")
            .recv()
            .await
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        let mut topics = self.topics.lock().expect("event registry");
        self.receiver.take();
        if topics
            .get(&self.owner)
            .is_some_and(|topic| topic.receiver_count() == 0)
        {
            topics.remove(&self.owner);
        }
    }
}

impl super::Store {
    pub fn subscribe(&self, owner: &str) -> Subscription {
        let mut topics = self.events.0.lock().expect("event registry");
        let topic = topics
            .entry(owner.to_owned())
            .or_insert_with(|| broadcast::channel(64).0);
        Subscription {
            topics: self.events.0.clone(),
            owner: owner.to_owned(),
            receiver: Some(topic.subscribe()),
        }
    }

    pub fn notify(&self, owner: &str, event: &str, data: Value) {
        if let Some(topic) = self.events.0.lock().expect("event registry").get(owner) {
            let _ = topic.send(json!({"event":event,"data":data}));
        }
    }
}
